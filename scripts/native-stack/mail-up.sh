#!/usr/bin/env bash
# GreenMail (SMTP/IMAP, TLS with the local test CA) inside the $P-db network namespace: loopback only
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
docker rm -f $P-mail >/dev/null 2>&1
docker run -d --name $P-mail --network container:$P-db -v $N/pki/server.p12:/home/greenmail/greenmail.p12:ro \
 -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=127.0.0.1 -Dgreenmail.tls.keystore.file=/home/greenmail/greenmail.p12 -Dgreenmail.tls.keystore.password=changeit -Dgreenmail.users=mailer:mailpw@localhost,second:secondpw@localhost -Dgreenmail.verbose' \
 greenmail/standalone:2.1.15@sha256:309ba544ea482e5d4265d09921cdab07c8dad2cc4481d715c9b8ff5d3f0a149f >/dev/null
for i in $(seq 1 30); do sleep 2; docker logs $P-mail 2>&1 | grep -q -i 'Started' && break; done
docker logs $P-mail 2>&1 | grep -i -E 'smtp|imap' | tail -6 | cut -c1-160
