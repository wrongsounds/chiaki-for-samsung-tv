#include "lan.h"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>

#include <chiaki/discovery.h>

#include "util.h"

namespace lan {
namespace {

const char kSearchPs4[] = "SRCH * HTTP/1.1\ndevice-discovery-protocol-version:" CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS4 "\n";
const char kSearchPs5[] = "SRCH * HTTP/1.1\ndevice-discovery-protocol-version:" CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS5 "\n";

int OpenSocket() {
  int fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  if (fd < 0) return -1;
  // Same local port range as chiaki's own discovery.
  for (int port = 9303; port <= 9319; port++) {
    struct sockaddr_in local;
    memset(&local, 0, sizeof(local));
    local.sin_family = AF_INET;
    local.sin_addr.s_addr = htonl(INADDR_ANY);
    local.sin_port = htons(port);
    if (bind(fd, reinterpret_cast<struct sockaddr*>(&local), sizeof(local)) == 0) return fd;
  }
  close(fd);
  return -1;
}

void Send(int fd, const std::string& ip, bool ps4) {
  struct sockaddr_in to;
  memset(&to, 0, sizeof(to));
  to.sin_family = AF_INET;
  to.sin_port = htons(ps4 ? CHIAKI_DISCOVERY_PORT_PS4 : CHIAKI_DISCOVERY_PORT_PS5);
  if (inet_pton(AF_INET, ip.c_str(), &to.sin_addr) != 1) return;
  const char* search = ps4 ? kSearchPs4 : kSearchPs5;
  sendto(fd, search, strlen(search) + 1, 0, reinterpret_cast<struct sockaddr*>(&to), sizeof(to));
}

std::string Header(const std::string& text, const char* key) {
  size_t at = text.find(std::string("\n") + key + ":");
  if (at == std::string::npos) return "";
  at += strlen(key) + 2;
  size_t end = text.find_first_of("\r\n", at);
  return text.substr(at, end == std::string::npos ? std::string::npos : end - at);
}

// Collects answers until the time is up, or until the first one when only one is expected.
std::vector<Host> Collect(int fd, bool ps4, int timeout_ms, bool first_only) {
  std::vector<Host> found;
  int64_t deadline = util::NowMs() + timeout_ms;
  for (;;) {
    int64_t left = deadline - util::NowMs();
    if (left <= 0) break;
    fd_set set;
    FD_ZERO(&set);
    FD_SET(fd, &set);
    struct timeval tv;
    tv.tv_sec = left / 1000;
    tv.tv_usec = (left % 1000) * 1000;
    if (select(fd + 1, &set, NULL, NULL, &tv) <= 0) break;
    char buf[1024];
    struct sockaddr_in from;
    socklen_t from_len = sizeof(from);
    ssize_t n = recvfrom(fd, buf, sizeof(buf) - 1, 0, reinterpret_cast<struct sockaddr*>(&from), &from_len);
    if (n <= 0) continue;
    std::string text(buf, static_cast<size_t>(n));
    if (text.compare(0, 9, "HTTP/1.1 ") != 0 || Header(text, "host-type") != (ps4 ? "PS4" : "PS5")) continue;
    int code = atoi(text.c_str() + 9);
    if (code != 200 && code != 620) continue;
    Host host;
    char ip[INET_ADDRSTRLEN] = "";
    inet_ntop(AF_INET, &from.sin_addr, ip, sizeof(ip));
    host.ip = ip;
    host.name = Header(text, "host-name");
    host.id = Header(text, "host-id");
    host.version = Header(text, "system-version");
    host.standby = code == 620;
    bool seen = false;
    for (size_t i = 0; i < found.size(); i++) seen = seen || found[i].ip == host.ip;
    if (!seen) found.push_back(host);
    if (first_only) break;
  }
  return found;
}

}  // namespace

bool Query(const std::string& ip, bool ps4, int timeout_ms, Host* out) {
  int fd = OpenSocket();
  if (fd < 0) return false;
  Send(fd, ip, ps4);
  std::vector<Host> found = Collect(fd, ps4, timeout_ms, true);
  close(fd);
  if (found.empty() || found[0].ip != ip) return false;
  *out = found[0];
  return true;
}

std::vector<Host> Scan(const std::string& local_ip, bool ps4, int timeout_ms) {
  size_t dot = local_ip.rfind('.');
  int fd = dot == std::string::npos ? -1 : OpenSocket();
  if (fd < 0) return std::vector<Host>();
  std::string prefix = local_ip.substr(0, dot + 1);
  for (int i = 1; i < 255; i++) Send(fd, prefix + util::Num(i), ps4);
  std::vector<Host> found = Collect(fd, ps4, timeout_ms, false);
  close(fd);
  return found;
}

}  // namespace lan
