// Native proof that the local mail infrastructure (GreenMail inside the owned stack's
// network namespace, TLS signed by a throwaway local CA) is reachable through the
// product's own strict-TLS paths: resolveImapTls + ImapFlow (IMAPS, rejectUnauthorized)
// and nodemailer SMTPS (verified chain, 127.0.0.1 SAN). No product code is bypassed.
import {ImapFlow} from 'imapflow'
import nodemailer from 'nodemailer'
import {randomUUID} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {resolveImapTls} from '@/lib/inbound-mail/imapTls'

const HOST='127.0.0.1',IMAPS=3993,SMTPS=3465
const mailbox={user:'mailer@localhost',pass:'mailpw'}
const imap=()=>new ImapFlow({host:HOST,port:IMAPS,...resolveImapTls({host:HOST,port:IMAPS,secure:true,environment:'test'}),auth:{user:'mailer',pass:mailbox.pass},logger:false,connectionTimeout:10000,greetingTimeout:10000})

describe('local TLS mail loopback',()=>{
 it('resolves strict TLS for the loopback IMAPS endpoint',()=>{
  expect(resolveImapTls({host:HOST,port:IMAPS,secure:true,environment:'test'})).toEqual({secure:true,tls:{rejectUnauthorized:true}})
  expect(()=>resolveImapTls({host:HOST,port:IMAPS,secure:true,environment:'test',rejectUnauthorized:false})).toThrow()
 })
 it('delivers a message over verified SMTPS and reads the exact bytes back over verified IMAPS',async()=>{
  const subject='native-loopback-'+randomUUID()
  const transport=nodemailer.createTransport({host:HOST,port:SMTPS,secure:true,auth:{user:'mailer',pass:mailbox.pass},requireTLS:true,tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'}})
  const info=await transport.sendMail({from:'second@localhost',to:mailbox.user,subject,text:'body-'+subject})
  expect(info.accepted).toEqual([mailbox.user])
  const client=imap()
  await client.connect()
  try {
   const lock=await client.getMailboxLock('INBOX')
   try {
    const found:string[]=[]
    for await (const m of client.fetch('1:*',{envelope:true,source:true})) if(m.envelope?.subject===subject) found.push(m.source?.toString('utf8')??'')
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('body-'+subject)
   } finally {lock.release()}
  } finally {await client.logout()}
 })
 it('refuses an unverified server name (certificate check stays on)',async()=>{
  const client=new ImapFlow({host:'localhost',port:IMAPS,secure:true,tls:{rejectUnauthorized:true,servername:'wrong.example.invalid'},auth:{user:'mailer',pass:mailbox.pass},logger:false,connectionTimeout:5000,greetingTimeout:5000})
  client.on('error',()=>undefined)
  await expect(client.connect()).rejects.toBeTruthy()
})
})
