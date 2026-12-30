#!/usr/bin/env bash
# Spärr för utgående trafik i simuleringen (kräver root i den avskilda containern).
# 1) Allt som körs via sim-exec.sh har grupp 4242 och får bara nå lokala portar för databas, API, app och provbrevlåda.
# 2) Databasens containrar får inte lämna den lokala bryggan.
set -euo pipefail
G=4242
iptables -N SIM_OUT 2>/dev/null || iptables -F SIM_OUT
iptables -C OUTPUT -m owner --gid-owner $G -j SIM_OUT 2>/dev/null || iptables -I OUTPUT 1 -m owner --gid-owner $G -j SIM_OUT
iptables -A SIM_OUT -o lo -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A SIM_OUT -o lo -p tcp -m multiport --dports 3000:3010,54320:54329 -j ACCEPT   # app, API, databas
iptables -A SIM_OUT -o lo -p tcp -m multiport --dports 3025,3143,3465,3993 -j ACCEPT      # lokal provbrevlåda (GreenMail)
iptables -A SIM_OUT -j REJECT
UT=$(awk '$2=="00000000"{print $1; exit}' /proc/net/route)
iptables -C DOCKER-USER -o "$UT" -j REJECT 2>/dev/null || iptables -I DOCKER-USER 1 -o "$UT" -j REJECT
iptables -L SIM_OUT -n -v; iptables -L DOCKER-USER -n -v
