// Finding PS4 and PS5 consoles on the local network (unicast discovery, no broadcast needed).
#ifndef CHIAKI_TV_LAN_H
#define CHIAKI_TV_LAN_H

#include <string>
#include <vector>

namespace lan {

struct Host {
  std::string ip;
  std::string name;
  std::string id;       // the console's own identifier (host-id)
  std::string version;  // system-version, e.g. "09000000"
  bool standby;         // rest mode: needs a wake-up first
  Host() : standby(false) {}
};

// Asks one address whether a PS4 (or PS5) is there.
bool Query(const std::string& ip, bool ps4, int timeout_ms, Host* out);
// Asks every address of the TV's /24 network.
std::vector<Host> Scan(const std::string& local_ip, bool ps4, int timeout_ms);

}  // namespace lan

#endif
