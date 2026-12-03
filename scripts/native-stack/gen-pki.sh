#!/usr/bin/env bash
# Throwaway local CA + server certificate (SAN 127.0.0.1/localhost) and the PKCS12 keystore GreenMail loads. Test material only.
set -e; D=${1:?pki dir}; mkdir -p "$D"; cd "$D"
cat > ext.cnf <<'X'
[ca]
basicConstraints=critical,CA:true
keyUsage=critical,keyCertSign,cRLSign
[server]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,IP:127.0.0.1
X
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 3 -subj '/CN=SYNTHETIC NATIVE PROOFS LOOPBACK CA' -config ext.cnf -extensions ca
openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj '/CN=localhost'
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -set_serial 77 -days 3 -out server.pem -extfile ext.cnf -extensions server
openssl pkcs12 -export -in server.pem -inkey server.key -certfile ca.pem -name greenmail -out server.p12 -passout pass:changeit
chmod 644 server.p12; rm -f server.csr
