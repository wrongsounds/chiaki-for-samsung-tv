// Finding PS5 consoles on the local network (unicast discovery, no broadcast needed).
#ifndef CHIAKI_TV_LAN_H
#define CHIAKI_TV_LAN_H

#include <string>
#include <vector>

namespace lan {

struct Host {
  std::string ip;
  std::string name;
  bool standby;  // rest mode: needs a wake-up first
  Host() : standby(false) {}
};

// Asks one address whether a PS5 is there.
bool Query(const std::string& ip, int timeout_ms, Host* out);
// Asks every address of the TV's /24 network.
std::vector<Host> Scan(const std::string& local_ip, int timeout_ms);

}  // namespace lan

#endif
