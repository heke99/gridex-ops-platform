#!/usr/bin/env bash
# GreenMail (SMTP/IMAP, TLS with the local test CA) inside the np-db network namespace: loopback only
S=/tmp/claude-0/-home-user-gridex-ops-platform/e83e2cad-fc09-5338-b1a6-c24ca003ab97/scratchpad; N=$S/native-proofs2
docker rm -f np-mail >/dev/null 2>&1
docker run -d --name np-mail --network container:np-db -v $N/pki/server.p12:/home/greenmail/greenmail.p12:ro \
 -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=127.0.0.1 -Dgreenmail.tls.keystore.file=/home/greenmail/greenmail.p12 -Dgreenmail.tls.keystore.password=changeit -Dgreenmail.users=mailer:mailpw@localhost,second:secondpw@localhost -Dgreenmail.verbose' \
 greenmail/standalone:2.1.3 >/dev/null
for i in $(seq 1 30); do sleep 2; docker logs np-mail 2>&1 | grep -q -i 'Started' && break; done
docker logs np-mail 2>&1 | grep -i -E 'smtp|imap' | tail -6 | cut -c1-160
