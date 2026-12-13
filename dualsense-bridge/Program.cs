// DsInputBridge: reads the DualSense touchpad and gyroscope/accelerometer
// straight from the TV's kernel (/dev/input/eventN), something the browser
// (and therefore plain Chiaki) cannot see. It is launched once with root rights
// (by whatever means the user has for running commands as root) and then keeps
// running on its own as a separate process, serving its state over HTTP on
// 127.0.0.1 (never on the network). The unprivileged Chiaki for Samsung TV app queries it.
//
// It does not touch the gamepad that Chiaki already uses through the Gamepad API:
// it only reads and never "grabs" (EVIOCGRAB) the gamepad, so buttons, sticks and
// rumble stay as they are. ONE exception: Samsung's "gamepad-service" virtual
// keyboard (through which the TV turns the PS button into a system key). While the
// app asks for it (heartbeat ?grab=1 every few ms) it is grabbed so that the PS
// button does NOT open Samsung menus; without a heartbeat (2.5 s) it is released
// on its own, and if this process dies the kernel releases it too. The PS button is
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace DsInputBridge
{
    // One finger on the touchpad (the kernel's type B multi-touch protocol).
    internal sealed class TouchSlot
    {
        public int TrackingId = -1; // -1 = no finger
        public int X;
        public int Y;
    }

    internal static class State
    {
        public static readonly object Lock = new object();
        public static readonly TouchSlot[] Touch = { new TouchSlot(), new TouchSlot() };
        public static bool TouchClick; // BTN_LEFT: physical click of the touchpad
        // Accelerometer in "g" and gyroscope in rad/s, already scaled with the real
        // resolution reported by the gamepad itself (ioctl EVIOCGABS), the same way chiaki-ng
        // does with a DualSense paired directly over Bluetooth (setsu/setsu.c).
        public static float AccelX, AccelY, AccelZ;
        public static float GyroX, GyroY, GyroZ;
        public static long MotionTimestampUs;     // MSC_TIMESTAMP of the motion packet, if it arrives
        public static long Seq;                   // incremented on every SYN_REPORT received
        public static DateTime? TouchpadConnectedAt;
        public static DateTime? MotionConnectedAt;
        public static string LastError = "";
        public static bool PsDown;               // BTN_MODE (PS button) pressed now
        public static long PsCount;              // number of PS button presses
        public static long GrabUntilMs;          // heartbeat: keep the grab until this timestamp
        public static long GameModeUntilMs;      // heartbeat (?gm=1): keep the TV's Game Mode on until this timestamp
        public static string GameModeState = "off"; // off | on | unavailable
        public static bool KeyGrabbed;           // Samsung keyboard grabbed now
        public static string GrabError = "";
        public static int BatteryPct = -1;       // gamepad battery % (-1 = unknown)
        public static int BatteryStatus = -1;    // 0 discharging, 1 charging, 2 full
        public static bool HidMode;              // motion/touch read from hidraw (the kernel reports them as zero)

        // Small debug ring buffer: the Chiaki for Samsung TV app sends its JS errors here
        // (window.onerror / unhandled promises) because there is no easy way to see the
        // TV browser's console from outside. Only for debugging a session; can be removed later.
        public static readonly List<string> DebugLog = new List<string>();
    }

    // The TV's own Game Mode (the same setting as in its menu), through the TV firmware library.
    // Optional: if the library or the function is missing, this does nothing.
    internal static class Avoc
    {
        [DllImport("/usr/lib/libavoc.so", EntryPoint = "avoc_set_game_mode")]
        private static extern int SetGameMode(int saveType, int mode);

        public static bool On() { try { return SetGameMode(0, 1) == 0; } catch { return false; } }

        public static void Off()
        {
            try { SetGameMode(1, 0); SetGameMode(0, 0); } catch { }
        }
    }

    internal static class Native
    {
        [DllImport("libc", SetLastError = true)]
        public static extern int setsid();

        [DllImport("libc", SetLastError = true)]
        public static extern int open(string pathname, int flags);

        [DllImport("libc", SetLastError = true)]
        public static extern int close(int fd);

        [DllImport("libc", SetLastError = true)]
        public static extern long read(int fd, byte[] buf, long count);

        // ssize_t/size_t are 32-bit on this linux-arm: declaring them as
        // "long" (64-bit) misaligns the value P/Invoke reads back from register
        // r0 (the write works, but the returned value is garbage and the code
        // above treats it as a failure even though it did write).
        [DllImport("libc", SetLastError = true)]
        public static extern int write(int fd, byte[] buf, int count);

        [DllImport("libc", SetLastError = true, EntryPoint = "ioctl")]
        public static extern int ioctl(int fd, uint request, byte[] buf);

        // EVIOCGRAB = _IOW('E', 0x90, int): arg 1 = agarrar, 0 = soltar.
        [DllImport("libc", SetLastError = true, EntryPoint = "ioctl")]
        public static extern int ioctl_val(int fd, uint request, IntPtr arg);
        public const uint EVIOCGRAB = 0x40044590u;

        public const int O_RDONLY = 0;
        public const int O_WRONLY = 1;
        public const int O_NONBLOCK = 0x800; // ARM/Linux generic

        // EVIOCGABS(abs) = _IOR('E', 0x40 + abs, struct input_absinfo); struct is
        // 6 x int32 (value,minimum,maximum,fuzz,flat,resolution) = 24 bytes.
        public static uint EVIOCGABS(int abs) => 0x80184540u + (uint)abs;

        // Reads the resolution (6th field) of an ABS axis. 0 if the ioctl fails.
        public static int GetAbsResolution(int fd, int absCode)
        {
            var buf = new byte[24];
            if (ioctl(fd, EVIOCGABS(absCode), buf) != 0) return 0;
            return BitConverter.ToInt32(buf, 20);
        }
    }

    // A raw /dev/input event: struct input_event (16 bytes on 32-bit ARM:
    // timeval de 8 bytes + type(2) + code(2) + value(4)).
    internal readonly struct RawEvent
    {
        public readonly ushort Type;
        public readonly ushort Code;
        public readonly int Value;
        public RawEvent(ushort type, ushort code, int value) { Type = type; Code = code; Value = value; }
    }

    internal static class EvCodes
    {
        public const ushort EV_SYN = 0x00;
        public const ushort EV_KEY = 0x01;
        public const ushort EV_REL = 0x02;
        public const ushort EV_ABS = 0x03;
        public const ushort EV_MSC = 0x04;

        public const ushort SYN_REPORT = 0;

        public const ushort BTN_LEFT = 0x110;
        public const ushort BTN_MODE = 0x13c; // PS button

        public const ushort ABS_X = 0x00;
        public const ushort ABS_Y = 0x01;
        public const ushort ABS_Z = 0x02;
        public const ushort ABS_RX = 0x03;
        public const ushort ABS_RY = 0x04;
        public const ushort ABS_RZ = 0x05;

        public const ushort ABS_MT_SLOT = 0x2f;
        public const ushort ABS_MT_TOUCH_MAJOR = 0x30;
        public const ushort ABS_MT_POSITION_X = 0x35;
        public const ushort ABS_MT_POSITION_Y = 0x36;
        public const ushort ABS_MT_TRACKING_ID = 0x39;

        public const ushort MSC_TIMESTAMP = 0x05;
    }

    internal sealed class DeviceReader
    {
        private readonly string _wantedNameSubstring;
        private readonly bool _exact;
        private readonly Action<RawEvent> _onEvent;
        private readonly Action<bool> _onConnected;
        private readonly Action<int> _onFdOpen; // optional: to read EVIOCGABS once
        private int _activeSlot;

        public DeviceReader(string wantedNameSubstring, Action<RawEvent> onEvent, Action<bool> onConnected, Action<int> onFdOpen = null, bool exact = false)
        {
            _wantedNameSubstring = wantedNameSubstring;
            _exact = exact;
            _onEvent = onEvent;
            _onConnected = onConnected;
            _onFdOpen = onFdOpen;
        }

        public void Run()
        {
            while (true)
            {
                string node = FindNode(_wantedNameSubstring, _exact);
                if (node == null)
                {
                    _onConnected(false);
                    Thread.Sleep(2000);
                    continue;
                }
                try
                {
                    ReadLoop(node);
                }
                catch (Exception ex)
                {
                    State.LastError = _wantedNameSubstring + ": " + ex.Message;
                }
                _onConnected(false);
                Thread.Sleep(1500);
            }
        }

        private void ReadLoop(string node)
        {
            using (var fs = new FileStream(node, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1, FileOptions.None))
            {
                if (_onFdOpen != null)
                {
                    int fd = (int)fs.SafeFileHandle.DangerousGetHandle();
                    _onFdOpen(fd);
                }
                _onConnected(true);
                var buf = new byte[16];
                while (true)
                {
                    int got = ReadExact(fs, buf, 16);
                    if (got != 16) return; // dispositivo desconectado
                    ushort type = BitConverter.ToUInt16(buf, 8);
                    ushort code = BitConverter.ToUInt16(buf, 10);
                    int value = BitConverter.ToInt32(buf, 12);
                    _onEvent(new RawEvent(type, code, value));
                }
            }
        }

        private static int ReadExact(FileStream fs, byte[] buf, int count)
        {
            int total = 0;
            while (total < count)
            {
                int n = fs.Read(buf, total, count - total);
                if (n <= 0) return total;
                total += n;
            }
            return total;
        }

        // Looks in /proc/bus/input/devices for the /dev/input/eventN node whose name
        // contains wantedNameSubstring. Repeated on every reconnection because the
        // event number can change.
        public static string FindNode(string wantedNameSubstring, bool exact = false)
        {
            string text;
            try { text = File.ReadAllText("/proc/bus/input/devices"); }
            catch { return null; }
            foreach (var block in Regex.Split(text, "\n\n"))
            {
                var nameMatch = Regex.Match(block, "^N: Name=\"(.*)\"", RegexOptions.Multiline);
                var handlersMatch = Regex.Match(block, "^H: Handlers=(.*)$", RegexOptions.Multiline);
                if (!nameMatch.Success || !handlersMatch.Success) continue;
                if (exact ? nameMatch.Groups[1].Value != wantedNameSubstring
                          : nameMatch.Groups[1].Value.IndexOf(wantedNameSubstring, StringComparison.Ordinal) < 0) continue;
                var eventMatch = Regex.Match(handlersMatch.Groups[1].Value, @"event\d+");
                if (!eventMatch.Success) continue;
                return "/dev/input/" + eventMatch.Value;
            }
            return null;
        }

        public void HandlePsEvent(RawEvent e)
        {
            if (e.Type != EvCodes.EV_KEY || e.Code != EvCodes.BTN_MODE) return;
            lock (State.Lock)
            {
                State.PsDown = e.Value != 0;
                if (e.Value == 1) State.PsCount++;
            }
        }

        public void HandleTouchEvent(RawEvent e)
        {
            lock (State.Lock)
            {
                switch (e.Type)
                {
                    case EvCodes.EV_ABS:
                        if (e.Code == EvCodes.ABS_MT_SLOT) { _activeSlot = (e.Value == 0 || e.Value == 1) ? e.Value : _activeSlot; }
                        else if (e.Code == EvCodes.ABS_MT_TRACKING_ID) { State.Touch[_activeSlot].TrackingId = e.Value; }
                        else if (e.Code == EvCodes.ABS_MT_POSITION_X) { State.Touch[_activeSlot].X = e.Value; }
                        else if (e.Code == EvCodes.ABS_MT_POSITION_Y) { State.Touch[_activeSlot].Y = e.Value; }
                        break;
                    case EvCodes.EV_KEY:
                        if (e.Code == EvCodes.BTN_LEFT) State.TouchClick = e.Value != 0;
                        break;
                    case EvCodes.EV_SYN:
                        if (e.Code == EvCodes.SYN_REPORT) State.Seq++;
                        break;
                }
            }
        }

        // Resolution of each axis (counts per g or per degree/s), read once when
        // opening the device with EVIOCGABS; 0 until then or if the ioctl fails.
        public int AccelResX = 1, AccelResY = 1, AccelResZ = 1;
        public int GyroResX = 1, GyroResY = 1, GyroResZ = 1;
        private const float DEG2RAD = (float)(Math.PI / 180.0);

        public void ReadMotionResolutions(int fd)
        {
            int rx = Native.GetAbsResolution(fd, EvCodes.ABS_X); if (rx != 0) AccelResX = rx;
            int ry = Native.GetAbsResolution(fd, EvCodes.ABS_Y); if (ry != 0) AccelResY = ry;
            int rz = Native.GetAbsResolution(fd, EvCodes.ABS_Z); if (rz != 0) AccelResZ = rz;
            int grx = Native.GetAbsResolution(fd, EvCodes.ABS_RX); if (grx != 0) GyroResX = grx;
            int gry = Native.GetAbsResolution(fd, EvCodes.ABS_RY); if (gry != 0) GyroResY = gry;
            int grz = Native.GetAbsResolution(fd, EvCodes.ABS_RZ); if (grz != 0) GyroResZ = grz;
        }

        public void HandleMotionEvent(RawEvent e)
        {
            lock (State.Lock)
            {
                switch (e.Type)
                {
                    case EvCodes.EV_ABS:
                        // Same convention as chiaki-ng/setsu: accel in "g" (raw/resolution),
                        // gyro in rad/s (DEG2RAD * raw/resolution).
                        if (e.Code == EvCodes.ABS_X) State.AccelX = (float)e.Value / AccelResX;
                        else if (e.Code == EvCodes.ABS_Y) State.AccelY = (float)e.Value / AccelResY;
                        else if (e.Code == EvCodes.ABS_Z) State.AccelZ = (float)e.Value / AccelResZ;
                        else if (e.Code == EvCodes.ABS_RX) State.GyroX = DEG2RAD * e.Value / GyroResX;
                        else if (e.Code == EvCodes.ABS_RY) State.GyroY = DEG2RAD * e.Value / GyroResY;
                        else if (e.Code == EvCodes.ABS_RZ) State.GyroZ = DEG2RAD * e.Value / GyroResZ;
                        break;
                    case EvCodes.EV_MSC:
                        if (e.Code == EvCodes.MSC_TIMESTAMP) State.MotionTimestampUs = e.Value;
                        break;
                    case EvCodes.EV_SYN:
                        if (e.Code == EvCodes.SYN_REPORT) State.Seq++;
                        break;
                }
            }
        }
    }

    // Writes to the DualSense (through /dev/hidraw, bypassing the kernel driver)
    // the Bluetooth output report that enables the adaptive triggers.
    // Format confirmed by cross-checking two independent open source codebases
    // (SDL_hidapi_ps5.c and dualsensectl): 78-byte report 0x31 with a CRC32 at
    // the end; bits 0x04/0x08 of the first byte of the data area enable the
    // right/left trigger. The "mode + parameters" bytes of each trigger arrive
    // ready-made from the console itself (Chiaki for Samsung TV only forwards them, it does
    // not interpret them).
    internal static class HidrawWriter
    {
        private static readonly object Lock = new object();
        private static int _fd = -1;
        private static byte _seq;
        private static readonly uint[] Crc32Table = BuildCrc32Table();

        private static uint[] BuildCrc32Table()
        {
            var table = new uint[256];
            for (uint i = 0; i < 256; i++)
            {
                uint c = i;
                for (int k = 0; k < 8; k++)
                    c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1;
                table[i] = c;
            }
            return table;
        }

        // Finds the DualSense's /dev/hidraw* node by its driver in sysfs
        // (more reliable than a fixed number, which can change after a reconnect).
        internal static string FindNode() { return FindHidrawNode(); }

        private static string FindHidrawNode()
        {
            try
            {
                foreach (var dir in Directory.GetDirectories("/sys/class/hidraw"))
                {
                    string ueventPath = Path.Combine(dir, "device", "uevent");
                    string text;
                    try { text = File.ReadAllText(ueventPath); } catch { continue; }
                    if (text.IndexOf("DRIVER=playstation", StringComparison.Ordinal) >= 0)
                        return "/dev/" + Path.GetFileName(dir);
                }
            }
            catch { }
            return null;
        }

        private static bool EnsureOpen()
        {
            if (_fd >= 0) return true;
            string node = FindHidrawNode();
            if (node == null) return false;
            int fd = Native.open(node, Native.O_WRONLY);
            if (fd < 0) return false;
            _fd = fd;
            return true;
        }

        // left11/right11: 11 bytes each (1 of "mode" + 10 of parameters), exactly as
        // the console sends them. null = that trigger is left alone (the report is
        // still sent with that block zeroed, which the gamepad reads as "no effect"
        // for that side since the console keeps repeating the active state).
        public static bool SendTriggerEffects(byte[] left11, byte[] right11)
        {
            lock (Lock)
            {
                if (!EnsureOpen()) return false;
                var data = NewReport();
                data[3] = 0x0C; // valid_flag0: 0x04 gatillo derecho | 0x08 gatillo izquierdo
                if (right11 != null && right11.Length == 11) Array.Copy(right11, 0, data, 13, 11);
                if (left11 != null && left11.Length == 11) Array.Copy(left11, 0, data, 24, 11);
                return WriteReport(data);
            }
        }

        // Light bar colour (RGB exactly as the console sends it).
        public static bool SendLedColor(byte r, byte g, byte b)
        {
            lock (Lock)
            {
                if (!EnsureOpen()) return false;
                var data = NewReport();
                data[4] = 0x04; // valid_flag1: enables the LED colour
                data[47] = r;   // ucLedRed   (struct offset 44 -> buffer 44+3)
                data[48] = g;   // ucLedGreen
                data[49] = b;   // ucLedBlue
                return WriteReport(data);
            }
        }

        // Player number: lights up the small LEDs under the touchpad following
        // PlayStation's fixed pattern (1 to 4 players). Table and bit 0x20 ("instant
        // change") taken from SDL_hidapi_ps5.c.
        private static readonly byte[] PlayerLightPattern = { 0x04, 0x0A, 0x15, 0x1B, 0x1F, 0x11, 0x0E };

        public static bool SendPlayerIndex(int index)
        {
            if (index < 0 || index >= PlayerLightPattern.Length) return false;
            lock (Lock)
            {
                if (!EnsureOpen()) return false;
                var data = NewReport();
                data[4] = 0x10; // valid_flag1: enables the touchpad LEDs
                data[46] = (byte)(PlayerLightPattern[index] | 0x20); // ucPadLights
                return WriteReport(data);
            }
        }

        private static byte[] NewReport()
        {
            var data = new byte[78];
            data[0] = 0x31; // Bluetooth report id
            data[1] = (byte)((_seq & 0x0F) << 4); // seq_tag in the high nibble
            _seq++;
            data[2] = 0x10; // fixed tag (seen in SDL and dualsensectl)
            return data;
        }

        private static bool WriteReport(byte[] data)
        {
            uint crc = 0xFFFFFFFF;
            crc = Crc32Table[(crc ^ 0xA2) & 0xFF] ^ (crc >> 8); // 0xA2: HIDP header, not sent
            for (int i = 0; i < 74; i++) crc = Crc32Table[(crc ^ data[i]) & 0xFF] ^ (crc >> 8);
            crc = ~crc;
            data[74] = (byte)crc;
            data[75] = (byte)(crc >> 8);
            data[76] = (byte)(crc >> 16);
            data[77] = (byte)(crc >> 24);

            int written = Native.write(_fd, data, data.Length);
            if (written != data.Length)
            {
                // The gamepad may have reconnected (different node): it is
                // reopened on the next attempt instead of insisting here.
                try { Native.close(_fd); } catch { }
                _fd = -1;
                return false;
            }
            return true;
        }
    }

    internal static class Program
    {
        private const int Port = 8196; // 127.0.0.1 only

        private static void Main()
        {
            try { Native.setsid(); } catch { /* seguir igualmente */ }

            DeviceReader touch = null;
            touch = new DeviceReader("DualSense Wireless Controller Touchpad", e => touch.HandleTouchEvent(e), connected =>
            {
                lock (State.Lock) { if (!connected) { State.TouchpadConnectedAt = null; ResetTouch(); } else State.TouchpadConnectedAt = DateTime.UtcNow; }
            });

            DeviceReader motion = null;
            motion = new DeviceReader("DualSense Wireless Controller Motion Sensors", e => motion.HandleMotionEvent(e), connected =>
            {
                lock (State.Lock) State.MotionConnectedAt = connected ? DateTime.UtcNow : (DateTime?)null;
            }, fd => motion.ReadMotionResolutions(fd));

            DeviceReader ps5Pad = null;
            ps5Pad = new DeviceReader("DualSense Wireless Controller", e => ps5Pad.HandlePsEvent(e), c => { }, null, true);
            DeviceReader ds4Pad = null;
            ds4Pad = new DeviceReader("Wireless Controller", e => ds4Pad.HandlePsEvent(e), c => { }, null, true);
            new Thread(ps5Pad.Run) { IsBackground = true }.Start();
            new Thread(ds4Pad.Run) { IsBackground = true }.Start();
            new Thread(KeyGrabLoop) { IsBackground = true }.Start();
            new Thread(GameModeLoop) { IsBackground = true }.Start();
            new Thread(BatteryLoop) { IsBackground = true }.Start();
            new Thread(touch.Run) { IsBackground = true }.Start();
            new Thread(motion.Run) { IsBackground = true }.Start();

            RunHttpServer();
        }

        // Grabs/releases Samsung's virtual keyboard according to the app's heartbeat.
        // DualSense battery: read from the input reports of /dev/hidraw*
        // (several processes can read at once). Bluetooth: 78-byte report 0x31,
        // status in byte 54; USB: 64-byte report 0x01, byte 53. Low nibble =
        // level 0-10, high nibble = 0 discharging / 1 charging / 2 full (as the
        // Linux hid-playstation driver does).
        // Fallback for when the TV's kernel reports gyro/tilt as zero (happens when it
        // cannot read the gamepad's calibration data): the raw values are read from
        // the Bluetooth report 0x31 and scaled with the DualSense's nominal values
        // (accelerometer 8192 per g, gyroscope 16.4 per degree/s).
        private static void HandleHidReport(byte[] b, ref int deadCount, float[] gyroBias)
        {
            short gx = BitConverter.ToInt16(b, 17), gy = BitConverter.ToInt16(b, 19), gz = BitConverter.ToInt16(b, 21);
            short ax = BitConverter.ToInt16(b, 23), ay = BitConverter.ToInt16(b, 25), az = BitConverter.ToInt16(b, 27);
            uint ts = BitConverter.ToUInt32(b, 29);
            bool rawAlive = ax != 0 || ay != 0 || az != 0;
            lock (State.Lock)
            {
                if (!State.HidMode)
                {
                    bool evdevDead = State.AccelX == 0 && State.AccelY == 0 && State.AccelZ == 0;
                    if (rawAlive && evdevDead) { if (++deadCount > 60) State.HidMode = true; }
                    else deadCount = 0;
                    if (!State.HidMode) return;
                }
                const float DEG2RAD = (float)(Math.PI / 180.0);
                float[] g = { gx, gy, gz };
                bool still = Math.Abs(gx - gyroBias[0]) < 40 && Math.Abs(gy - gyroBias[1]) < 40 && Math.Abs(gz - gyroBias[2]) < 40;
                if (still) for (int i = 0; i < 3; i++) gyroBias[i] += (g[i] - gyroBias[i]) * 0.002f;
                State.AccelX = ax / 8192f; State.AccelY = ay / 8192f; State.AccelZ = az / 8192f;
                State.GyroX = DEG2RAD * (gx - gyroBias[0]) / 16.4f;
                State.GyroY = DEG2RAD * (gy - gyroBias[1]) / 16.4f;
                State.GyroZ = DEG2RAD * (gz - gyroBias[2]) / 16.4f;
                State.MotionTimestampUs = ts / 3;
                State.TouchClick = (b[11] & 0x02) != 0;
                for (int i = 0; i < 2; i++)
                {
                    int o = 34 + i * 4;
                    bool active = (b[o] & 0x80) == 0;
                    State.Touch[i].TrackingId = active ? (b[o] & 0x7F) : -1;
                    if (active)
                    {
                        State.Touch[i].X = b[o + 1] | ((b[o + 2] & 0x0F) << 8);
                        State.Touch[i].Y = (b[o + 2] >> 4) | (b[o + 3] << 4);
                    }
                }
                State.Seq++;
            }
        }

        private static void BatteryLoop()
        {
            byte[] buf = new byte[128];
            while (true)
            {
                string node = HidrawWriter.FindNode();
                if (node == null)
                {
                    lock (State.Lock) { State.BatteryPct = -1; State.BatteryStatus = -1; }
                    Thread.Sleep(3000);
                    continue;
                }
                try
                {
                    using (var fs = new FileStream(node, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1, false))
                    {
                        int deadCount = 0;
                        float[] gyroBias = new float[3];
                        lock (State.Lock) State.HidMode = false;
                        while (true)
                        {
                            int n = fs.Read(buf, 0, buf.Length);
                            if (n <= 0) break;
                            if (buf[0] == 0x31 && n >= 42) HandleHidReport(buf, ref deadCount, gyroBias);
                            int idx = -1;
                            if (buf[0] == 0x31 && n >= 55) idx = 54;
                            else if (buf[0] == 0x01 && n >= 54) idx = 53;
                            if (idx < 0) continue;
                            int level = buf[idx] & 0x0F, st = buf[idx] >> 4;
                            int pct = st == 2 ? 100 : Math.Min(level * 10 + 5, 100);
                            lock (State.Lock) { State.BatteryPct = pct; State.BatteryStatus = st; }
                        }
                    }
                }
                catch { }
                Thread.Sleep(2000);
            }
        }

        // Game Mode follows the heartbeat from the app: on while a stream is running and the app asks for it
        // (?gm=1), off a couple of seconds after the heartbeat stops (stream ended, app closed or crashed).
        private static void GameModeLoop()
        {
            bool applied = false;
            while (true)
            {
                try
                {
                    bool want;
                    lock (State.Lock) want = Environment.TickCount64 < State.GameModeUntilMs;
                    if (want && !applied)
                    {
                        bool ok = Avoc.On();
                        lock (State.Lock) State.GameModeState = ok ? "on" : "unavailable";
                        applied = ok;
                        if (!ok) { lock (State.Lock) State.GameModeUntilMs = 0; }
                    }
                    else if (!want && applied)
                    {
                        Avoc.Off();
                        applied = false;
                        lock (State.Lock) State.GameModeState = "off";
                    }
                }
                catch { }
                Thread.Sleep(500);
            }
        }

        private static void KeyGrabLoop()
        {
            int fd = -1;
            while (true)
            {
                try
                {
                    bool want;
                    lock (State.Lock) want = Environment.TickCount64 < State.GrabUntilMs;
                    if (want && fd < 0)
                    {
                        string node = DeviceReader.FindNode("gamepad-service", true);
                        if (node != null)
                        {
                            int f = Native.open(node, 0 /* O_RDONLY */);
                            if (f >= 0)
                            {
                                if (Native.ioctl_val(f, Native.EVIOCGRAB, (IntPtr)1) == 0)
                                {
                                    fd = f;
                                    lock (State.Lock) { State.KeyGrabbed = true; State.GrabError = ""; }
                                }
                                else
                                {
                                    lock (State.Lock) State.GrabError = "EVIOCGRAB failed (errno " + Marshal.GetLastWin32Error() + ")";
                                    Native.close(f);
                                }
                            }
                            else lock (State.Lock) State.GrabError = "open failed (errno " + Marshal.GetLastWin32Error() + ")";
                        }
                    }
                    else if (!want && fd >= 0)
                    {
                        Native.ioctl_val(fd, Native.EVIOCGRAB, (IntPtr)0);
                        Native.close(fd);
                        fd = -1;
                        lock (State.Lock) State.KeyGrabbed = false;
                    }
                }
                catch (Exception ex) { lock (State.Lock) State.GrabError = ex.Message; }
                Thread.Sleep(100);
            }
        }

        private static void ResetTouch()
        {
            foreach (var t in State.Touch) { t.TrackingId = -1; t.X = 0; t.Y = 0; }
            State.TouchClick = false;
        }

        private static void RunHttpServer()
        {
            var listener = new HttpListener();
            listener.Prefixes.Add("http://127.0.0.1:" + Port + "/");
            listener.Start();
            while (true)
            {
                HttpListenerContext ctx;
                try { ctx = listener.GetContext(); }
                catch { continue; }
                try { Handle(ctx); }
                catch { try { ctx.Response.Abort(); } catch { } }
            }
        }

        private static void Handle(HttpListenerContext ctx)
        {
            var res = ctx.Response;
            res.Headers.Set("Access-Control-Allow-Origin", "null"); // the Chiaki for Samsung TV app runs from origin "file://"
            res.Headers.Set("Cache-Control", "no-store");
            string path = ctx.Request.Url.AbsolutePath;
            string body;
            if (path == "/state")
            {
                string query = ctx.Request.Url.Query ?? "";
                if (query.Contains("grab=1"))
                    lock (State.Lock) State.GrabUntilMs = Environment.TickCount64 + 2500;
                if (query.Contains("gm=1"))
                    lock (State.Lock) State.GameModeUntilMs = Environment.TickCount64 + 2500;
                body = BuildStateJson();
            }
            else if (path == "/health") body = "{\"ok\":true}";
            else if (path == "/log" && ctx.Request.HttpMethod == "POST")
            {
                string text;
                using (var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) text = sr.ReadToEnd();
                lock (State.Lock)
                {
                    State.DebugLog.Add(DateTime.UtcNow.ToString("HH:mm:ss.fff") + " " + text);
                    while (State.DebugLog.Count > 200) State.DebugLog.RemoveAt(0);
                }
                body = "{\"ok\":true}";
            }
            else if (path == "/log")
            {
                lock (State.Lock) body = "[" + string.Join(",", State.DebugLog.ConvertAll(JsonString)) + "]";
            }
            else if (path == "/trigger" && ctx.Request.HttpMethod == "POST")
            {
                string text;
                using (var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) text = sr.ReadToEnd();
                byte[] left = ParseHex11Field(text, "left");
                byte[] right = ParseHex11Field(text, "right");
                bool ok = HidrawWriter.SendTriggerEffects(left, right);
                body = ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            else if (path == "/led" && ctx.Request.HttpMethod == "POST")
            {
                string text;
                using (var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) text = sr.ReadToEnd();
                byte r = ParseByteField(text, "r");
                byte g = ParseByteField(text, "g");
                byte b = ParseByteField(text, "b");
                bool ok = HidrawWriter.SendLedColor(r, g, b);
                body = ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            else if (path == "/player" && ctx.Request.HttpMethod == "POST")
            {
                string text;
                using (var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) text = sr.ReadToEnd();
                int index = ParseByteField(text, "index");
                bool ok = HidrawWriter.SendPlayerIndex(index);
                body = ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            else { res.StatusCode = 404; body = "{}"; }
            var bytes = Encoding.UTF8.GetBytes(body);
            res.ContentType = "application/json";
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes, 0, bytes.Length);
            res.OutputStream.Close();
        }

        private static string BuildStateJson()
        {
            lock (State.Lock)
            {
                var sb = new StringBuilder();
                sb.Append('{');
                sb.Append("\"seq\":").Append(State.Seq).Append(',');
                sb.Append("\"touchpadConnected\":").Append(State.TouchpadConnectedAt.HasValue ? "true" : "false").Append(',');
                sb.Append("\"motionConnected\":").Append(State.MotionConnectedAt.HasValue ? "true" : "false").Append(',');
                sb.Append("\"ps\":{\"down\":").Append(State.PsDown ? "true" : "false").Append(",\"count\":").Append(State.PsCount).Append(",\"grabbed\":").Append(State.KeyGrabbed ? "true" : "false").Append("},");
                sb.Append("\"gameMode\":\"").Append(State.GameModeState).Append("\",");
                sb.Append("\"battery\":{\"pct\":").Append(State.BatteryPct).Append(",\"status\":").Append(State.BatteryStatus).Append("},");
                sb.Append("\"touchClick\":").Append(State.TouchClick ? "true" : "false").Append(',');
                sb.Append("\"hidMode\":").Append(State.HidMode ? "true" : "false").Append(',');
                sb.Append("\"touches\":[");
                for (int i = 0; i < State.Touch.Length; i++)
                {
                    if (i > 0) sb.Append(',');
                    var t = State.Touch[i];
                    sb.Append("{\"id\":").Append(t.TrackingId).Append(",\"x\":").Append(t.X).Append(",\"y\":").Append(t.Y).Append('}');
                }
                sb.Append("],");
                sb.Append("\"motion\":{");
                sb.Append("\"accelX\":").Append(State.AccelX).Append(',');
                sb.Append("\"accelY\":").Append(State.AccelY).Append(',');
                sb.Append("\"accelZ\":").Append(State.AccelZ).Append(',');
                sb.Append("\"gyroX\":").Append(State.GyroX).Append(',');
                sb.Append("\"gyroY\":").Append(State.GyroY).Append(',');
                sb.Append("\"gyroZ\":").Append(State.GyroZ).Append(',');
                sb.Append("\"timestampUs\":").Append(State.MotionTimestampUs);
                sb.Append('}');
                if (!string.IsNullOrEmpty(State.LastError))
                    sb.Append(",\"lastError\":").Append(JsonString(State.LastError));
                sb.Append('}');
                return sb.ToString();
            }
        }

        private static string JsonString(string s)
        {
            return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
        }

        // Extracts a "key":"<22 hex>" field (11 bytes: mode + 10 parameters)
        // from a simple JSON without adding a separate library.
        private static byte[] ParseHex11Field(string json, string key)
        {
            var m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*\"([0-9a-fA-F]{22})\"");
            if (!m.Success) return null;
            string hex = m.Groups[1].Value;
            var bytes = new byte[11];
            for (int i = 0; i < 11; i++) bytes[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
            return bytes;
        }

        // Extracts a simple numeric field "key":123 from a JSON without a library.
        private static byte ParseByteField(string json, string key)
        {
            var m = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(\\d+)");
            if (!m.Success) return 0;
            int v = int.Parse(m.Groups[1].Value);
            return (byte)Math.Max(0, Math.Min(255, v));
        }
    }
}
