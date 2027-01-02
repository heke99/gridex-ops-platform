import { execFileSync } from 'node:child_process'
import { readDb01Workflow } from './helpers/db01WorkflowSource'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { describe, expect, it, vi } from 'vitest'

import { readPr1266SchemaCapture } from './helpers/db05PredecessorSchema'
import { db01ContrlSchemaSha256, readDb01ContrlSchemaCapture } from './helpers/db01ContrlSchemaCapture'

// Each case starts Python; a loaded runner with coverage needs more than the default 5 s.
vi.setConfig({ testTimeout: 60_000 })

const currentSchema = 'e8d9514b24f6ce755af567d44ec0af07f4ca5cf6e39e42a45d2dbc72d9dba17c'
const previousWriterSchema = '0962ddd7da411ffedb981175ed52c906d4acfefe53c792b2eda48e0b83a71204'
const billnegSchema = '7be173f82eb8797daeeeb144e843f11142952dad9acbabd1e5bba1347fdc2bd2'
const capturedInvoiceSchema = '28b4c52af08c366f6ff9e87b11aa031e1cd447568f8f90ae53e51be74dde37ed'
const capturedCustomerSyncSchema = '7fff9a74934e350bb84fbdddcb293e4a57b2846fd320f025871ab04dc288b4f2'
const capturedArchiveReadSchema = 'cc9a8508b6dc80287b1028a09447c0a756cedf3242fca2ce79305975a97859c0'
const capturedClassificationReadSchema = 'c89520f508234ac39ee145346daf5f50152d2ad6dc48af43c777871f49383217'
const capturedFindingsSchema = '406ea36e9c8b3c0ef403925ebf050f1aa3d7e6483d7a6cb7a225b69ecef883ac'
const capturedMatchedE66Schema = '66c01e5981ed81eef35e3e7e408cec0b16a991ba9298bd53314ee435069edbae'
const capturedMixedE66RepliesSchema = '14ee8db3cd2782ffb60ffe509c08f809821bc038e22900eddff4d269e509a19a'
const capturedSessionAckSchema = 'f38815b254f76906d016f83a600a3d6bddc05ed75567e77022b4d594905b9ad2'
const capturedAc0048c2Schema = '549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f'
const capturedRoleProfileSchema = '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8'
// 20261202230000 restores only gridex_utilts_binding.persist_series_v2, outside every DB01 closure.
const capturedT3017RestoreSchema = '9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3'
// d19d45037 (20261203*): writer definitions unchanged; only the session-actor ACL gains the NOLOGIN inspection reader.
const capturedFollowupSchema = '836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd'
// 928fc621f (20261203120000): writer closure, ACLs and CONTRL byte-identical to 836f2d95.
const capturedRcFollowupSchema = '800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28'
// P9 1bfd1119a (20261204100000): only 18 non-writer table ACLs narrow; writer closure, ACLs and CONTRL byte-identical to 800b91b2.
const capturedP9GrantRevocationSchema = '4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365'
// e9800e044 (P11 on 800b91b2): only the ten fresh-install legacy tables (20261204163000).
const capturedP11LegacyTablesSchema = 'a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef'
// bb341dfbe (P11 merged over P9): 4a4a4050 plus the same ten tables; writer closure, ACLs and CONTRL unchanged.
const capturedP11OnP9Schema = '52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff'
// PR #1289 retention purge (20261205100000..100200) over 52401c3f: purge tables/functions and four non-writer erasure/audit19 bodies.
const capturedRetentionPurgeC30Schema = '74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6'
// PR #1289 head 37871bb5b: 74b1c3fd plus the company-scoped erasure retention key (20261205100300).
const capturedRetentionPurgeSchema = 'f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55'
// PR #1291 head e457f7cf9 (20261206090000/090100 over main 7e1421591): f4b6432f with only the audit19_source_contract_v1 body changed.
const capturedAudit19UnregSchema = 'c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add'
// PR #1294 head 17cc58f90 (P4 critical-row audit 20261207100000..100300 over c7756e00): audit trigger body/triggers,
// one restrictive audit_logs policy and the AUDIT19 pin; writer closure, ACLs and CONTRL unchanged.
const capturedP4AuditSchema = '57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f'
// PR #1292 head 68cb8d292 (portal/application retention 20261207110000/110100 over 57f286d3): new portal retention
// tables/RPCs, the narrow record_target_guard_v1 exception and the AUDIT19 portal keys; writer closure and CONTRL unchanged.
const capturedPortalRetentionSchema = 'd7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d'
// PR #1295 head 1bea3e169 (20261207200000..200200 over d7f592e7): fiscal-year retention_until, erasure plan attachment
// decision and the erasure plan AUDIT19 pin 9954ae92 -> 3b85cfa6; writer closure and CONTRL unchanged.
const capturedRetentionFiscalYearSchema = '42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0'
// PR #1298 head 36d326e6c (customer-data purge system actor 20261207500000 over 42bc6c41): service account,
// viewer membership grant/trigger and protection guard; writer closure and CONTRL unchanged.
const capturedSysActorSchema = '92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb'
// PR #1293 head a023e55f1 (wipe of flagged test customers 20261207700000 over 92dcc049): storage-deletion queue
// for the wiped customers' files; writer closure and CONTRL compared below.
const capturedTestWipeSchema = 'b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99'
// PR #1305 head 337b67ee4 (TERM01.05 price-basis contract scope 20261205160000 over b47ba9d0); writer closure
// and CONTRL compared below.
const capturedTerm0105Schema = 'f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7'
// Schema batch PR #1313 head 0f61bbd24 (white-label tables 20261207400000 + provider mirror credited guard 20261207950000 over f3e10bd1); writer closure
// and CONTRL compared below.
const capturedSchemaBatchSchema = 'ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f'
// PR #1304 head aaef6839d (BILLNEG01.04 credit notes 20261207900000 + reference grants 20261207800000/810000 over ff862523); writer closure
// and CONTRL compared below.
const capturedCreditSchema = 'b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25'
// PR #1319 head 656eaea17 (invoice credit totals 20261208000000, public offer VAT 20261208100000, purge batch limit
// 20261208300000 over b069a277); writer closure and CONTRL compared below.
const capturedBatch1319Schema = '77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2'
// Step-1 schema batch PR #1336 head 3f6bb1a84 (S1-A/B/C/E/G migrations 20261208510000-20261208570000 over 77ca6d7e);
// writer closure and CONTRL compared below.
const capturedS1BatchSchema = '025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9'
// Step-2 train PR #1349 head 63c05731c (TR-09 20261208580000, EU 2026/855 20261208590000, Z04L/Z14 20261208600000,
// rule editions 20261208610000/20261208610100 over 025b4f3c); writer closure and CONTRL compared below.
const capturedS2TrainSchema = 'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62'
// Step-3 train PR #1354 head 860716066 (20261208700000-20261208729000 over bdd7df35, 81fd49fe at 0e3d14ee5 before the
// in-place corrections of 20261208700000/20261208710000); writer closure and CONTRL compared below.
const capturedS3PreCorrectionSchema = '81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1'
// 0f7807d3 (head 860716066) before the F-6 company guards and company-scoped key (head d9e7d1005).
const capturedS3PreGuardSchema = '0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa'
// 7c99ca55 (head d9e7d1005) before the ACK causality second-precision forward 20261208840000 (PR #1361).
const capturedS3PreAckSchema = '7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664'
const capturedS3TrainSchema = '38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a'
// Combined train PR #1362 (steps 4, 1, 2, 6 and 9: 20261208800000-20261208830000, 20261210100000,
// 20261210610000 and 20261211000100-20261211000800 over 38c80a3c); writer closure and CONTRL compared below.
const capturedS4TrainSchema = '4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa'
// Train PR #1362 head 85614098f (s8b 20261213000100 and steps 10-11 rest 20261213100000-20261213100300 over 4e30d381).
const capturedS4RestSchema = '0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b'
// Train PR #1362 head 2824d7af9: 0d15cf19 minus the customer_protected_identities guard policy (20261213104100).
const capturedS4ProtSchema = '8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3'
// PR #1383 head 5d3dc23ac: 8bbba44e plus 20261213104000, 200100, 290000 and 310000.
const capturedS8RestSchema = '1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f'
// PR #1383 head 6bbc15014: 1292d63f plus 20261213200000 and 20261213200150 (withdrawal business-day end).
const capturedS8WithdrawalSchema = 'ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0'
// PR #1383 head 77387ff9e: ec8a1562 with the company-scoped split-child index (F-8).
const capturedS8SplitScopeSchema = '89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806'
// PR #1392 head d49880a2a: 89d6e0ea plus 20261213410000, 420000, 510000 and 600000.
const capturedReleaseReceiptSchema = 'fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0'
// PR #1436 head 8027a273c: fc324c3d plus the CRL source system proposals (20261213900000).
const capturedCrlProposalSchema = '08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9'
// PR #1441 head e4245813d: 08bc56d5 with the drift alarm kind held_dgi_e66_sweep (20261214010000).
const capturedHeldE66SweepAlarmSchema = '8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48'
// PR #1446 head 01f5558c1: 8a69196c with TRUNCATE revoked from anon and authenticated on every table (20261214100000).
const capturedRevokeTruncateSchema = '88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39'
// PR #1455 head 922744da3: 88f2eaa0 with four function bodies replaced (20261214200000 ediel_read_* company scope,
// 20261214600000 CRL source decisions/proposals require a platform superadmin).
const capturedEdi07CrlAdminSchema = '92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e'
// PR #1456 head cb0c0d8c9 (stacked on #1455): 92e5d186 plus one new service_role-only SECURITY DEFINER function
// public.gridex_avtalslank_preparation_v1 and its ACL (20261215000000).
const capturedAvtalslankPreparationSchema = '4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd'
// PR #1462 head e8497ab11 (stacked on #1456): 4871ff7a plus the customer purge outstanding-count function
// (20261214800000) and the contract termination first-notice-wins forward (20261215200000).
const capturedTerminationFirstNoticeSchema = 'd575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504'
const capturedWorkspaceSchema = 'd2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d'
const capturedInitialInviteSchema = '7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f'
// DB176 capture 49776992196, migrations 709–722. The 259 writer definitions and ACLs are unchanged.
const capturedDb176Schema = '9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78'
// ACK profile validity, upgrade artifact 17236096321. Same 259 names and ACLs, only the ACK route selector body changes.
const capturedAgtScopeSchema = '06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403'
const capturedE73MonthSchema = '2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c'
const capturedBindingSchema = '98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7'
const capturedNoticePrecisionSchema = '7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d'
const capturedE33SettlementSchema = '048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2'
const capturedT26G03Schema = '226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131'
const capturedConvergenceSchema = 'b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404'
// Capture 50842471794: T26 channel audit rows (20261221500000) and termination_notice_received_at (20261221500100).
const capturedTerminationNoticeReceivedSchema = '3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0'
// Capture 50849171315: command-only trigger guard for termination_notice_received_at (20261221500100).
const capturedNoticeReceivedGuardSchema = '162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546'
// Capture 50924853406: production value constraints, billing period exclusion and ACK answer guards (20261222050000).
const capturedValueConstraintsSchema = 'c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa'
// Capture 51127144195: the combined R44.3 delivery (20261222100000 to 20261223920100).
const capturedCombinedDeliverySchema = '3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099'
// Capture 51156461620: owner in the staff role normalizer, OPS user management unchanged (20261222060000).
const captured51156461620Schema = 'f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af'
// Capture 51200425407: Collection 1 of R44.5.6 changes the rule review, interruption review, CRL source and leading zero functions.
const captured51200425407Schema = 'db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8'
// Capture 51223054102: Z15C keep-closed and Z15 ending review functions.
const captured51223054102Schema = '8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59'
// Capture 51225262559: protection classes, corrected billing underlay exits and the new-business gate.
const captured51225262559Schema = '98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb'
// Capture 51534254639: the readable received Z02 (20261226300000).
const captured51534254639Schema = 'efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278'
// Capture 51547749540: collection 5 (20261227000000, 20261227800000).
const captured51547749540Schema = '1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c'
// Capture 51556392815: collection 4 (20261226700000, 20261226800000, 20261227100000).
const captured51556392815Schema = '86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608'
// Capture 51578143885: collection 6 (20261227200000 to 20261231850000).
const captured51578143885Schema = '2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02'
// Capture 51586895434: collection 7 (20261230000000 to 20261231870000).
const captured51586895434Schema = '1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6'
// Capture 51625818591: collection 8 (20261231880000 to 20270102100000).
const captured51625818591Schema = '6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187'
// Capture 51641968002: Two function bodies outside the reviewed closures changed: the waiting queue claim and the rejected sender reading..
const captured51641968002Schema = '48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529'
// Capture 51671183104: Tenant lifecycle guards on ediel_outbox for every role.
const captured51671183104Schema = 'cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821'
// Capture 51641992666: collection 9 (20270102200000 to 20270102213000).
const captured51641992666Schema = 'e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760'
// Capture 51672469814: Collection 9 with the tenant lifecycle guards for every role.
const captured51672469814Schema = 'bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b'
// Capture 51711458254: collections 10 and 11 (20261229000000 to 20270120540091).
const captured51711458254Schema = 'ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a'
const changed51711458254 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-ec059ee5-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 51717850457: collection 12 (20270120500000 to 20270120596000).
const captured51717850457Schema = '3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1'
const changed51717850457 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-3ebb69f0-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 51791206983: collection 13 (20270120593001 to 20270120631001).
const captured51791206983Schema = '256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5'
const changed51791206983 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-256f9fae-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 51807160921: collection 14 (20270120632001 to 20270120640001).
const captured51807160921Schema = '46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84'
const changed51807160921 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-46c086d9-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52036754023: collection 15 (20270120641001 to 20270120679071).
const captured52036754023Schema = '2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106'
// Capture 52077850103: Enforce the existing address version on facility replies.
const captured52077850103Schema = '183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6'
// Capture 52190356851 through 20270120679098, reproduced by 52193116194.
const captured52190356851Schema = '4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22'
const changed52190356851 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-4582242c-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52201621635 through 20270120679143.
const captured52201621635Schema = '4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0'
const changed52201621635 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-4bc4d653-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52358759823 through 20270120679162.
const captured52358759823Schema = '4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a'
const changed52358759823 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-4961cff2-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52636457940 through 20270120679195.
const captured52636457940Schema = 'e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824'
const changed52636457940 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-e884dd74-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52643390486 through 20270120679197.
const captured52643390486Schema = 'bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716'
const changed52643390486 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-bc0f926d-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52795150073 through 20270120679241.
const captured52795150073Schema = '8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734'
const changed52795150073 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-8c8dd147-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52837121660 through 20270120679257.
const captured52837121660Schema = 'a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912'
const changed52837121660 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-a4c7c15e-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52844561775 through 20270120679269.
const captured52844561775Schema = 'e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
const changed52844561775 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-e43a5f62-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52938920582 through 20270120679276.
const captured52938920582Schema = 'ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56'
const changed52938920582 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-ebb5e8e3-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 52965694655 through 20270120679277.
const captured52965694655Schema = 'da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db'
const changed52965694655 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-da526068-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 53028084590: collection 16 (20270120679278 to 20270120680052).
const captured53028084590Schema = '2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0'
const changed53028084590 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-2cc69f70-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 53133552161: collection 17 (20270120680220 to 20270120680627).
const captured53133552161Schema = 'cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6'
const changed53133552161 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-cc63930d-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 53154401389: collection 18 (20270120680640 to 20270120680643).
const captured53154401389Schema = '7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca'
const changed53154401389 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-7df06dd5-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
// Capture 53161064758: collection 19 (20270120680628 to 20270120680646).
const captured53161064758Schema = 'a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8'
// Capture 53163329879: registry changes after approval and the age of the inbound answer queue.
const captured53163329879Schema = 'c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663'
// Capture 53193914779: shared grid owner settlement and recheck from the registry file, and the supplier metering route for companies with two roles.
const captured53193914779Schema = 'fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6'
// Capture 53202728371: reviewed grid areas move to their registry owner, missing grid owner certificates are looked up, and duplicate names match without company form.
const captured53202728371Schema = '53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e'
// Capture 53235856522: collection 20 (20270120680650 to 20270120680694).
const captured53235856522Schema = '539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f'
// Capture 53284552419: failed certificate program checks are tried again every hour.
const captured53284552419Schema = 'b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4'
// Capture 53311393784: opening verified grid owner routes handles many owners within the time limit and prepared reply routes open when a company is approved.
const captured53311393784Schema = '6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd'
const changed53235856522 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-539369de-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed53161064758 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-a27054a2-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed52036754023 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-2e273fc7-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51641992666 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-e21ac3ce-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51625818591 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-6bcb6512-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51586895434 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-1017ed72-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51578143885 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-2c968466-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51556392815 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-86d9716a-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51547749540 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-1dffd96a-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const changed51225262559 = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-98d93f56-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const combinedDelivery = JSON.parse(readFileSync('__tests__/fixtures/db01-capture-3f59de29-changed-objects.json', 'utf8')) as { changed: string[][]; modified: string[][]; removed: string[][] }
const capturedR15Schema = '5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e'
const capturedApprovalSchema = 'd29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83'
const capturedE66SeparateSchema = '23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2'
const capturedMixedWatchSchema = '7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6'
const capturedWatchSupplySchema = '65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177'
const capturedDirectionCoverageSchema = 'df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b'
const capturedK06Schema = 'b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573'
const capturedAckValiditySchema = 'de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773'
const capturedNoticeCalendarSchema = '9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a'
const post949Schema = 'a0f788f2517b919c91dc4c655565da04a456548a25692f0de7fb25bcd4046afc'

// Compile only the observer with synthetic source/catalog ports. This does not
// execute the workflow, psql, a backend, or a native public creator.
const harness = String.raw`
import ast, hashlib, json, pathlib, re, sys, tempfile, textwrap
case=json.loads(sys.argv[1]);lines=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read']().splitlines()
start=next(i for i,line in enumerate(lines) if 'cat > "$DB01_PRIVATE/qualify-current-guards.py"' in line)+1
end=next(i for i in range(start,len(lines)) if lines[i].strip()=='PY')
tree=ast.parse(textwrap.dedent('\n'.join(lines[start:end])))
definition=next((node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='observe_current_write_api'),None)
if definition is None:raise RuntimeError('write_api_observer_missing')
root='public.gridex_enqueue_normal_supplier_switch_v1';guard='gridex_fixture.guard_v1'
functions={root:[(('public','FUNCTION','gridex_enqueue_normal_supplier_switch_v1(uuid)'),'p uuid','begin perform gridex_fixture.guard_v1(p); insert into public.ediel_outbox(id) values(p); end;')],guard:[(('gridex_fixture','FUNCTION','guard_v1(uuid)'),'p uuid','begin perform public.gridex_enqueue_normal_supplier_switch_v1(p); end;')]}
if case.get('unknown'):functions[root][0]=(functions[root][0][0],'p uuid','begin perform gridex_missing.rule_v1(p); end;')
if case.get('missingSource'):del functions[root]
if case.get('overload'):functions[guard].append((('gridex_fixture','FUNCTION','guard_v1(uuid, uuid)'),'a uuid, b uuid','begin return; end;'))
default=[{'schema':'gridex_fixture','name':'guard_v1','identity_arguments':'p uuid','body_sha256':'a'*64}]
rows=case.get('rows',default);queries=[]
def sql(query):queries.append(query);return json.dumps(rows)
def fail(message):raise RuntimeError(message)
with tempfile.TemporaryDirectory(prefix='gridex-db01-observer-unit-') as folder:
 path=pathlib.Path(folder)/'receipt.json';receipt={'checkout_sha':'synthetic-source','root_source':{'blobs':{'supabase/schema.sql':{'sha256':'b'*64}}}}
 namespace={'json':json,'re':re,'sha':lambda s:hashlib.sha256(s.encode()).hexdigest(),'sql':sql,'fail':fail,'source_functions':functions,'expected':{('public','TABLE','ediel_outbox'):'synthetic table'},'receipt':receipt,'receipt_path':path}
 exec(compile(ast.Module(body=[definition],type_ignores=[]),'<extracted-observer>','exec'),namespace)
 error=None
 try:namespace['observe_current_write_api']()
 except Exception as e:error=str(e)
 saved=pathlib.Path(folder)/'current-write-api-observation.json'
 print(json.dumps({'queries':queries,'error':error,'observation':json.loads(saved.read_text()) if saved.exists() else None,'receipt':json.loads(path.read_text()) if path.exists() else None}))
`
function observe(input: Record<string, unknown> = {}) {
  return JSON.parse(execFileSync('python3', ['-c', harness, JSON.stringify(input)], { encoding: 'utf8', timeout: 20_000 })) as {
    queries: string[]; error: string | null;
    observation: { status: string; native_or_approval_credit: boolean; entry_name_present: boolean; missing_function_names: string[]; planned_function_names: string[]; canonical_function_definitions: unknown[]; observed_functions: Array<Record<string, unknown>>; relation_tokens: string[]; unresolved_source_names: string[] };
    receipt: { current_write_api_observation: unknown };
  }
}
const root = 'public.gridex_enqueue_normal_supplier_switch_v1'
describe('DB01 prospective current write API observation', () => {
  it('records absence and genuine metadata without granting native or approval credit', () => {
    const result = observe()
    expect(result.error).toBeNull()
    expect(result.observation).toMatchObject({ status: 'OBSERVED_ONLY', native_or_approval_credit: false, entry_name_present: false, missing_function_names: [root] })
    expect(result.observation.planned_function_names).toEqual(['gridex_fixture.guard_v1', root])
    expect(result.observation.relation_tokens).toEqual(['public.ediel_outbox'])
    expect(result.receipt.current_write_api_observation).toEqual(result.observation)
  })
  it('queries only pg_catalog metadata and never invokes or installs a prospective function', () => {
    const result = observe()
    expect(result.queries).toHaveLength(1)
    expect(result.queries[0].trim()).toMatch(/^select\s/i)
    expect(result.queries[0]).toContain('pg_catalog.pg_proc')
    expect(result.queries[0]).not.toMatch(/\b(?:insert|update|delete|create|alter|grant|revoke|truncate)\s/i)
    expect(result.queries[0]).not.toContain('private synthetic')
  })
  it('does not confuse a present entry name with dependency or behavioral qualification', () => {
    const result = observe({ rows: [{ schema: 'public', name: 'gridex_enqueue_normal_supplier_switch_v1', identity_arguments: 'p uuid', body_sha256: 'c'.repeat(64) }] })
    expect(result.observation).toMatchObject({ entry_name_present: true, status: 'OBSERVED_ONLY', native_or_approval_credit: false })
    expect(result.observation.missing_function_names).toEqual(['gridex_fixture.guard_v1'])
  })
  it('preserves overload definitions and every observed overload rather than choosing one', () => {
    const result = observe({ overload: true, rows: [{ schema: 'gridex_fixture', name: 'guard_v1', identity_arguments: 'p uuid', body_sha256: 'a'.repeat(64) }, { schema: 'gridex_fixture', name: 'guard_v1', identity_arguments: 'a uuid, b uuid', body_sha256: 'd'.repeat(64) }] })
    expect(result.observation.canonical_function_definitions).toHaveLength(3)
    expect(result.observation.observed_functions).toHaveLength(2)
  })
  it('does not silently discard unresolved source tokens or claim their qualification', () => {
    const result = observe({ unknown: true, rows: [] })
    expect(result.observation.unresolved_source_names).toEqual(['gridex_missing.rule_v1'])
    expect(result.observation.native_or_approval_credit).toBe(false)
  })
  it('fails closed when the frozen canonical coordinator source is absent', () => {
    expect(observe({ missingSource: true })).toMatchObject({ error: 'db01_current_write_api_source_missing', observation: null, queries: [] })
  })
  it('refuses an unexpected catalog result shape', () => {
    expect(observe({ rows: {} })).toMatchObject({ error: 'db01_current_write_api_observation_shape', observation: null })
  })
  it('refuses metadata outside its exact canonical prospective name set', () => {
    expect(observe({ rows: [{ schema: 'private_foreign', name: 'unexpected', body_sha256: 'a'.repeat(64) }] })).toMatchObject({ error: 'db01_current_write_api_observation_scope', observation: null })
  })
  it('does not expose arbitrary catalog fields or raw body/default/ACL/configuration values', () => {
    const result = observe({ rows: [{ schema: 'gridex_fixture', name: 'guard_v1', identity_arguments: 'p uuid', body_sha256: 'a'.repeat(64), raw_body: 'private synthetic body', defaults: 'private synthetic value', acl: 'private synthetic role', config: 'private synthetic config' }] })
    expect(JSON.stringify(result.observation)).not.toContain('private synthetic')
  })
})

const installHarness = String.raw`
import ast, copy, hashlib, json, pathlib, re, sys, tempfile, textwrap, types
case=json.loads(sys.argv[1]);actual_root=pathlib.Path.cwd()
lines=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read'](actual_root).splitlines()
start=next(i for i,line in enumerate(lines) if 'cat > "$DB01_PRIVATE/qualify-current-guards.py"' in line)+1
end=next(i for i in range(start,len(lines)) if lines[i].strip()=='PY')
tree=ast.parse(textwrap.dedent('\n'.join(lines[start:end])))
names={'blocks','reviewed_writer_price_series_reader_absence','current_write_api_schema_profile','current_write_api_install_spec','build_current_write_api_sql','install_current_write_api_projection'}
definitions=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in names]
if {node.name for node in definitions}!=names:raise RuntimeError('closed_write_api_projection_missing')
sha=lambda s:hashlib.sha256(s.encode()).hexdigest()
def fail(message):raise RuntimeError(message)
namespace={'hashlib':hashlib,'json':json,'re':re,'sha':sha,'fail':fail}
exec(compile(ast.Module(body=definitions,type_ignores=[]),'<closed-projection>','exec'),namespace)
original_spec=namespace['current_write_api_install_spec'](case.get('schema'))
schema=case.get('schema','0962ddd7da411ffedb981175ed52c906d4acfefe53c792b2eda48e0b83a71204')
actor=('public','FUNCTION','ediel_retention_lock_auth_actor_v1(uuid)')
projection=('public','FUNCTION','ediel_project_accepted_source_state_v1(uuid, text, uuid, uuid, text)')
coordinator=('public','FUNCTION','gridex_enqueue_normal_supplier_switch_v1(uuid, uuid, uuid, uuid, uuid, uuid, text)')
acl=('public','ACL','FUNCTION gridex_enqueue_normal_supplier_switch_v1(p_company_id uuid, p_switch_id uuid, p_intent_id uuid, p_message_id uuid, p_outbound_request_id uuid, p_actor_user_id uuid, p_expected_payload_hash text)')
stable=('public','TABLE','synthetic_preserved_relation')
expected={actor:'canonical actor',projection:'canonical projection',coordinator:'canonical coordinator',acl:'canonical acl',stable:'unchanged relation'}
if original_spec.get('projection_successor_body') and not case.get('successorMissing'):
 expected[projection]=namespace['blocks']((actual_root/'supabase/schema.sql').read_bytes().decode())[projection]
before_catalog={actor:'old actor',projection:'old projection',stable:'unchanged relation'}
after_catalog=dict(expected)
before_rows=[{'schema':'public','name':'ediel_project_accepted_source_state_v1','body_sha256':original_spec['projection_old_body']},{'schema':'public','name':'ediel_retention_lock_auth_actor_v1','body_sha256':original_spec['actor_old_body']}]
after_rows=copy.deepcopy(before_rows)
after_rows[0]['body_sha256']=original_spec['projection_new_body'] if case.get('successorNotInstalled') else original_spec.get('projection_successor_body') or original_spec['projection_new_body'];after_rows[1]['body_sha256']=original_spec['actor_new_body']
after_rows.append({'schema':'public','name':'gridex_enqueue_normal_supplier_switch_v1','body_sha256':original_spec['coordinator_body']})
definitions_meta=[{'identity':list(key),'body_sha256':'f'*64} for key in [actor,projection,coordinator]]
observation={'schema':'db01_current_write_api_observation_v1','status':'OBSERVED_ONLY','native_or_approval_credit':False,'source_sha':'synthetic-head','source_schema_sha256':schema,'entry_name_present':False,'planned_function_names':['public.ediel_project_accepted_source_state_v1','public.ediel_retention_lock_auth_actor_v1','public.gridex_enqueue_normal_supplier_switch_v1'],'canonical_function_definitions':definitions_meta,'observed_functions':before_rows,'missing_function_names':['public.gridex_enqueue_normal_supplier_switch_v1'],'relation_tokens':[],'unresolved_source_names':[]}
if case.get('sessionActorAcl'):
 session_fn=('public','FUNCTION','ediel_retention_session_actor_v1()');session_acl=('public','ACL','FUNCTION ediel_retention_session_actor_v1()')
 root_blocks=namespace['blocks']((actual_root/'supabase/schema.sql').read_bytes().decode())
 granted=root_blocks[session_acl];reader_line='GRANT ALL ON FUNCTION public.ediel_retention_session_actor_v1() TO gridex_price_series_inspection_reader;'
 replayed='\n'.join(line for line in granted.split('\n') if line!=reader_line)
 if case['sessionActorAcl']=='extraLoss':replayed='\n'.join(line for line in replayed.split('\n') if 'FROM PUBLIC' not in line)
 if case['sessionActorAcl']=='unrelatedGrant':replayed+='\nGRANT ALL ON FUNCTION public.ediel_retention_session_actor_v1() TO anon;'
 expected.update({session_fn:'canonical session actor',session_acl:granted})
 before_catalog.update({session_fn:'canonical session actor',session_acl:replayed});after_catalog.update({session_fn:'canonical session actor',session_acl:replayed})
 before_rows.insert(1,{'schema':'public','name':'ediel_retention_session_actor_v1','body_sha256':'e'*64});after_rows.insert(1,dict(before_rows[1]))
 definitions_meta.append({'identity':list(session_fn),'body_sha256':'f'*64})
 observation['planned_function_names'].insert(2,'public.ediel_retention_session_actor_v1')
spec=copy.deepcopy(original_spec);spec['function_count']=len(definitions_meta);spec['before_catalog_sha256']=sha(json.dumps(before_rows,sort_keys=True,separators=(',',':')));spec['canonical_definitions_sha256']=sha(json.dumps(definitions_meta,sort_keys=True,separators=(',',':')))
if case.get('preimageDrift'):before_rows[0]['body_sha256']='0'*64
if case.get('metadataDrift'):after_rows[0]['unexpected_flag']=True
if case.get('surroundingDrift'):after_catalog[stable]='changed unrelated relation'
if case.get('sourceAfterDrift'):after_catalog[coordinator]='not canonical'
if case.get('extraOverload'):after_rows.append(dict(after_rows[-1],identity_arguments='extra overload'))
runs=[];observe_calls=0;roles_calls=0;auth_calls=0;owner_calls=0
def observe_catalog():
 global observe_calls
 observe_calls+=1
 return (before_catalog if observe_calls==1 else after_catalog),{'system_identifier':'same synthetic database'}
def post_observation():
 current=copy.deepcopy(observation);current.update(entry_name_present=True,observed_functions=after_rows,missing_function_names=[])
 receipt['current_write_api_observation']=current
def roles():
 global roles_calls
 roles_calls+=1;return {'roles':'changed' if case.get('roleDrift') and roles_calls>1 else 'unchanged'}
def auth():
 global auth_calls
 auth_calls+=1;return {'definition':'changed' if case.get('authDrift') and auth_calls>1 else 'unchanged'}
def owners():
 global owner_calls
 owner_calls+=1
 rows=[{'kind':'FUNCTION','schema':'public','identity':'existing()','owner':'postgres'}]
 if case.get('ownerDrift') and owner_calls>1:rows[0]['owner']='unexpected'
 if owner_calls>1:rows.append({'kind':'FUNCTION','schema':'public','identity':'gridex_enqueue_normal_supplier_switch_v1(p uuid)','owner':'postgres'})
 return rows
def run(args,**kwargs):
 runs.append({'args':args,'sql':kwargs['input'].decode()})
 if case.get('unknownOutcome'):raise TimeoutError('synthetic opaque timeout')
 return types.SimpleNamespace(returncode=17 if case.get('ddlFailure') else 0)
with tempfile.TemporaryDirectory(prefix='gridex-closed-write-api-unit-') as folder:
 root=pathlib.Path(folder);evidence=root/'evidence';evidence.mkdir();path=evidence/'receipt.json';blobs={'supabase/schema.sql':{'sha256':schema}}
 for donor in original_spec['donors']:
  target=root/donor['path'];target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((actual_root/donor['path']).read_bytes());blobs[donor['path']]={key:donor[key] for key in ['mode','git_blob_oid','sha256']}
 if case.get('fileDrift'):(root/original_spec['donors'][0]['path']).write_text('unqualified source')
 if case.get('manifestDrift'):blobs[original_spec['donors'][0]['path']]['sha256']='0'*64
 if case.get('schemaDrift'):blobs['supabase/schema.sql']['sha256']='0'*64
 if case.get('observedSchema'):observation['source_schema_sha256']=case['observedSchema']
 receipt={'checkout_sha':'synthetic-head','root_source':{'blobs':blobs},'current_write_api_observation':observation}
 namespace.update(root=root,receipt=receipt,receipt_path=path,private=root,url='postgresql://postgres:postgres@127.0.0.1:54322/postgres',subprocess=types.SimpleNamespace(run=run),schemas={'public'},expected=expected,observe=observe_catalog,role_graph=roles,auth_uid=auth,catalog_owners=owners,observe_current_write_api=post_observation)
 if case.get('builder'):
  try:
   sql,donors=namespace['build_current_write_api_sql'](original_spec);result={'error':None,'sql':sql,'donors':donors,'spec':original_spec}
  except Exception as error:result={'error':str(error)}
 else:
  namespace['current_write_api_install_spec']=lambda schema=None:spec
  error=None
  try:namespace['install_current_write_api_projection']()
  except Exception as e:error=str(e)
  result={'error':error,'runs':len(runs),'receipt':receipt,'schemas':sorted(namespace['schemas'])}
 print(json.dumps(result))
`
function installProbe(input: Record<string, unknown> = {}) {
  return JSON.parse(execFileSync('python3', ['-c', installHarness, JSON.stringify(input)], { encoding: 'utf8', timeout: 20_000 })) as {
    error: string | null; runs: number; schemas: string[]; sql: string;
    donors: unknown[]; spec: { before_catalog_sha256: string; preimage_artifact_id: number };
    receipt: { current_write_api_projection?: { status: string; native_or_approval_credit: boolean } };
  }
}
describe('DB01 closed current write API source projection', () => {
  it('pins the genuine preimage and uses only the three existing canonical source donors', () => {
    const result = installProbe({ builder: true })
    expect(result.error).toBeNull()
    expect(result.spec).toMatchObject({ before_catalog_sha256: '5cce4d76375c81a8a8b38ee40c323e1aeb0b8b39b0aaae5d06924d88ecd76e0a', preimage_artifact_id: 15261795613 })
    expect(result.donors).toHaveLength(3)
    expect(result.sql).toMatch(/^BEGIN;/)
    expect(result.sql.trim()).toMatch(/COMMIT;$/)
    expect(result.sql).toContain('ediel_source_bound_ack_projection_unreviewed_preimage')
    expect(result.sql).toContain('db01_write_actor_metadata_changed')
    expect(result.sql).not.toContain('CREATE OR REPLACE FUNCTION public.ediel_pseudonymise_customer_retention_v1')
  })
  it('installs the reviewed ROOT successor of the accepted-source projection only for capture c34f39df', async () => {
    expect(installProbe({ builder: true, schema: capturedNoticeReceivedGuardSchema }).sql).not.toContain('db01_write_projection')
    const { sql, donors } = installProbe({ builder: true, schema: capturedValueConstraintsSchema })
    expect(donors).toHaveLength(3)
    const block = /DO \$db01_write_projection\$[\s\S]*?END \$db01_write_projection\$;/.exec(sql)![0]
    // Runs after the projection donor and before the coordinator, in the same transaction.
    expect(sql.indexOf('ediel_source_bound_ack_projection_unreviewed_preimage')).toBeLessThan(sql.indexOf(block))
    expect(sql.indexOf(block)).toBeLessThan(sql.search(/create (or replace )?function public\.gridex_enqueue_normal_supplier_switch_v1/i))
    const definition = (source: string) => /CREATE FUNCTION public\.ediel_project_accepted_source_state_v1\([\s\S]*?\n?\$_\$;/.exec(source)![0]
    const before = definition(execFileSync('git', ['show', '64de7e678eb3bf616ec76d95843a59706ae17d7e:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
    const db = new PGlite()
    await db.exec(`SET check_function_bodies = off; ${before}; COMMENT ON FUNCTION public.ediel_project_accepted_source_state_v1(uuid,text,uuid,uuid,text) IS 'kept';`)
    const state = async () => (await db.query<{ oid: number; body: string; rest: string }>(`SELECT p.oid, encode(sha256(convert_to(prosrc,'UTF8')),'hex') body, (to_jsonb(p)-'prosrc')::text rest
      FROM pg_proc p WHERE proname = 'ediel_project_accepted_source_state_v1'`)).rows
    const [old] = await state()
    expect(old.body).toBe('66d86e98130ca6f5e64ae966d710f35bce86204452febe714684025943a81f17')
    await db.exec(block)
    expect(await state()).toEqual([{ ...old, body: '410c86cf697b244b26dafa38e4a886a06b3916f51c992ab83c3af545b9e30032' }])
    // A second run, or any other preimage, is refused.
    await expect(db.exec(block)).rejects.toThrow('db01_write_projection_unreviewed_preimage')
    await db.close()
  }, 30_000)
  it('installs the same successor for the combined delivery capture 3f59de29', () => {
    expect(installProbe({ builder: true, schema: capturedCombinedDeliverySchema }).sql).toBe(installProbe({ builder: true, schema: capturedValueConstraintsSchema }).sql)
  })
  it.each([capturedValueConstraintsSchema, capturedCombinedDeliverySchema, captured51156461620Schema, captured51200425407Schema, captured51223054102Schema, captured51225262559Schema, captured51534254639Schema, captured51547749540Schema, captured51556392815Schema, captured51578143885Schema, captured51586895434Schema, captured51625818591Schema, captured51641968002Schema, captured51671183104Schema, captured51641992666Schema, captured51672469814Schema, captured51711458254Schema, captured51717850457Schema, captured51791206983Schema, captured51807160921Schema, captured52036754023Schema, captured52077850103Schema, captured52190356851Schema, captured52201621635Schema, captured52358759823Schema, captured52636457940Schema, captured52643390486Schema, captured52795150073Schema, captured52837121660Schema, captured52844561775Schema, captured52938920582Schema, captured52965694655Schema, captured53028084590Schema, captured53133552161Schema, captured53154401389Schema, captured53161064758Schema, captured53163329879Schema, captured53193914779Schema, captured53202728371Schema, captured53235856522Schema, captured53284552419Schema, captured53311393784Schema])('qualifies capture %s only when the successor body is the installed one', (schema) => {
    const result = installProbe({ schema })
    expect(result.error).toBeNull()
    expect(result.receipt.current_write_api_projection).toMatchObject({ status: 'PASS', native_or_approval_credit: false, source_schema_sha256: schema })
    expect(installProbe({ schema, successorNotInstalled: true }).error).toBe('db01_current_write_api_metadata_changed')
    expect(installProbe({ schema, successorMissing: true })).toMatchObject({ error: 'db01_current_write_api_successor_missing', runs: 0 })
    expect(installProbe({ schema, observedSchema: capturedNoticeReceivedGuardSchema })).toMatchObject({ error: 'db01_current_write_api_unqualified_preimage', runs: 0 })
  })
  it.each(['fileDrift', 'manifestDrift'])('refuses %s before executing any DDL', key => {
    expect(installProbe({ builder: true, [key]: true }).error).toBe('db01_current_write_api_donor_changed')
  })
  it.each([previousWriterSchema, billnegSchema, capturedInvoiceSchema, capturedCustomerSyncSchema, capturedArchiveReadSchema, capturedClassificationReadSchema, capturedFindingsSchema, capturedMatchedE66Schema, capturedMixedE66RepliesSchema, capturedSessionAckSchema, capturedAc0048c2Schema, capturedRoleProfileSchema, capturedT3017RestoreSchema, capturedFollowupSchema, capturedRcFollowupSchema, capturedP9GrantRevocationSchema, capturedP11LegacyTablesSchema, capturedP11OnP9Schema, capturedRetentionPurgeC30Schema, capturedRetentionPurgeSchema, capturedAudit19UnregSchema, capturedP4AuditSchema, capturedPortalRetentionSchema, capturedRetentionFiscalYearSchema])('qualifies the after-state and preserves the receipt schema %s', schema => {
    const result = installProbe({ schema })
    expect(result.error).toBeNull()
    expect(result.runs).toBe(1)
    expect(result.schemas).toEqual(['public'])
    expect(result.receipt.current_write_api_projection).toMatchObject({ status: 'PASS', native_or_approval_credit: false, source_schema_sha256: schema })
  })
  it.each([
    ['preimageDrift', 'db01_current_write_api_unqualified_preimage'],
    ['schemaDrift', 'db01_current_write_api_unqualified_preimage'],
  ])('refuses %s before any DDL', (key, code) => {
    const result = installProbe({ [key]: true })
    expect(result.error).toBe(code);expect(result.runs).toBe(0)
  })
  it.each([
    { schema: '0'.repeat(64) },
    { schema: billnegSchema, observedSchema: previousWriterSchema },
    { schema: capturedInvoiceSchema, observedSchema: billnegSchema },
    { schema: capturedCustomerSyncSchema, observedSchema: capturedInvoiceSchema },
    { schema: capturedArchiveReadSchema, observedSchema: capturedCustomerSyncSchema },
    { schema: capturedMixedE66RepliesSchema, observedSchema: capturedMatchedE66Schema },
    { schema: capturedSessionAckSchema, observedSchema: capturedMixedE66RepliesSchema },
    { schema: capturedAc0048c2Schema, observedSchema: capturedSessionAckSchema },
    { schema: capturedRoleProfileSchema, observedSchema: capturedAc0048c2Schema },
    { schema: capturedT3017RestoreSchema, observedSchema: capturedRoleProfileSchema },
    { schema: capturedFollowupSchema, observedSchema: capturedT3017RestoreSchema },
    { schema: capturedRcFollowupSchema, observedSchema: capturedFollowupSchema },
    { schema: capturedP9GrantRevocationSchema, observedSchema: capturedRcFollowupSchema },
    { schema: capturedP11LegacyTablesSchema, observedSchema: capturedRcFollowupSchema },
    { schema: capturedP11OnP9Schema, observedSchema: capturedP9GrantRevocationSchema },
    { schema: capturedRetentionPurgeSchema, observedSchema: capturedP11OnP9Schema },
    { schema: capturedAudit19UnregSchema, observedSchema: capturedRetentionPurgeSchema },
    { schema: capturedP4AuditSchema, observedSchema: capturedRetentionPurgeSchema },
    { schema: capturedPortalRetentionSchema, observedSchema: capturedP4AuditSchema },
    { schema: capturedRetentionFiscalYearSchema, observedSchema: capturedP4AuditSchema },
    { schema: capturedSysActorSchema, observedSchema: capturedRetentionFiscalYearSchema },
    { schema: capturedTestWipeSchema, observedSchema: capturedSysActorSchema },
    { schema: capturedTerm0105Schema, observedSchema: capturedTestWipeSchema },
    { schema: capturedSchemaBatchSchema, observedSchema: capturedTerm0105Schema },
    { schema: capturedCreditSchema, observedSchema: capturedSchemaBatchSchema },
    { schema: capturedBatch1319Schema, observedSchema: capturedCreditSchema },
    { schema: capturedS1BatchSchema, observedSchema: capturedBatch1319Schema },
    { schema: capturedS2TrainSchema, observedSchema: capturedS1BatchSchema },
    { schema: capturedS3TrainSchema, observedSchema: capturedS2TrainSchema },
    { schema: capturedS4TrainSchema, observedSchema: capturedS3TrainSchema },
    { schema: capturedS4RestSchema, observedSchema: capturedS4TrainSchema },
    { schema: capturedS4ProtSchema, observedSchema: capturedS4RestSchema },
    { schema: capturedS8RestSchema, observedSchema: capturedS4ProtSchema },
    { schema: capturedS8WithdrawalSchema, observedSchema: capturedS8RestSchema },
    { schema: capturedS8SplitScopeSchema, observedSchema: capturedS8WithdrawalSchema },
    { schema: capturedReleaseReceiptSchema, observedSchema: capturedS8SplitScopeSchema },
    { schema: capturedCrlProposalSchema, observedSchema: capturedReleaseReceiptSchema },
    { schema: capturedHeldE66SweepAlarmSchema, observedSchema: capturedCrlProposalSchema },
    { schema: capturedRevokeTruncateSchema, observedSchema: capturedHeldE66SweepAlarmSchema },
    { schema: capturedEdi07CrlAdminSchema, observedSchema: capturedRevokeTruncateSchema },
    { schema: capturedAvtalslankPreparationSchema, observedSchema: capturedEdi07CrlAdminSchema },
    { schema: capturedTerminationFirstNoticeSchema, observedSchema: capturedAvtalslankPreparationSchema },
    { schema: capturedWorkspaceSchema, observedSchema: capturedTerminationFirstNoticeSchema },
    { schema: capturedNoticeCalendarSchema, observedSchema: capturedWorkspaceSchema },
    { schema: capturedInitialInviteSchema, observedSchema: capturedNoticeCalendarSchema },
    { schema: capturedDb176Schema, observedSchema: capturedInitialInviteSchema },
    { schema: capturedAckValiditySchema, observedSchema: capturedDb176Schema },
  ])('refuses an unreviewed or mismatched schema before writer DDL: %j', input => {
    expect(installProbe(input)).toMatchObject({ error: 'db01_current_write_api_unqualified_preimage', runs: 0 })
  })
  it.each([capturedFollowupSchema, capturedRcFollowupSchema, capturedP9GrantRevocationSchema, capturedP11LegacyTablesSchema, capturedP11OnP9Schema, capturedRetentionPurgeC30Schema, capturedRetentionPurgeSchema, capturedAudit19UnregSchema, capturedP4AuditSchema, capturedPortalRetentionSchema, capturedRetentionFiscalYearSchema, capturedSysActorSchema, capturedTestWipeSchema, capturedTerm0105Schema, capturedSchemaBatchSchema, capturedCreditSchema, capturedBatch1319Schema, capturedS1BatchSchema])('accepts only the reviewed missing price-series reader grant on the session actor ACL for %s', schema => {
    const result = installProbe({ schema, sessionActorAcl: 'reviewed' })
    expect(result.error).toBeNull()
    expect(result.receipt.current_write_api_projection).toMatchObject({ status: 'PASS', native_or_approval_credit: false, source_schema_sha256: schema })
  })
  it.each([
    { schema: capturedT3017RestoreSchema, sessionActorAcl: 'reviewed' },
    { schema: capturedRcFollowupSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedRcFollowupSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedP9GrantRevocationSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedP9GrantRevocationSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedP11OnP9Schema, sessionActorAcl: 'extraLoss' },
    { schema: capturedP11OnP9Schema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedRetentionPurgeSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedRetentionPurgeSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedAudit19UnregSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedAudit19UnregSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedP4AuditSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedP4AuditSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedPortalRetentionSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedPortalRetentionSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedRetentionFiscalYearSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedRetentionFiscalYearSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedSysActorSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedSysActorSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedTestWipeSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedTestWipeSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedTerm0105Schema, sessionActorAcl: 'extraLoss' },
    { schema: capturedTerm0105Schema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedSchemaBatchSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedSchemaBatchSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedCreditSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedCreditSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedBatch1319Schema, sessionActorAcl: 'extraLoss' },
    { schema: capturedBatch1319Schema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedS1BatchSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedS1BatchSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedS2TrainSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedS2TrainSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedS3TrainSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedS3TrainSchema, sessionActorAcl: 'unrelatedGrant' },
    { schema: capturedS4TrainSchema, sessionActorAcl: 'extraLoss' },
    { schema: capturedS4TrainSchema, sessionActorAcl: 'unrelatedGrant' },
  ])('refuses any other session actor ACL difference: %j', input => {
    const result = installProbe(input)
    expect(result.error).toBe('db01_current_write_api_catalog_mismatch');expect(result.runs).toBe(1)
    expect(result.receipt.current_write_api_projection?.status).not.toBe('PASS')
  })
  it('does not retry an unknown DDL outcome or grant qualification', () => {
    const result = installProbe({ unknownOutcome: true })
    expect(result.error).toBe('db01_current_write_api_install_outcome_unknown');expect(result.runs).toBe(1)
    expect(result.receipt.current_write_api_projection?.status).not.toBe('PASS')
  })
  it('propagates a failed atomic installation without a second execution', () => {
    const result = installProbe({ ddlFailure: true })
    expect(result.error).toBe('db01_current_write_api_install_failed');expect(result.runs).toBe(1)
    expect(result.receipt.current_write_api_projection?.status).not.toBe('PASS')
  })
  it.each([
    ['metadataDrift', 'db01_current_write_api_metadata_changed'],
    ['surroundingDrift', 'db01_current_write_api_surroundings_changed'],
    ['sourceAfterDrift', 'db01_current_write_api_catalog_mismatch'],
    ['extraOverload', 'db01_current_write_api_coordinator_scope'],
    ['roleDrift', 'db01_current_write_api_authority_changed'],
    ['authDrift', 'db01_current_write_api_authority_changed'],
    ['ownerDrift', 'db01_current_write_api_authority_changed'],
  ])('never qualifies an unexpected %s', (key, code) => {
    const result = installProbe({ [key]: true })
    expect(result.error).toBe(code);expect(result.runs).toBe(1)
    expect(result.schemas).toEqual(['public'])
    expect(result.receipt.current_write_api_projection?.status).not.toBe('PASS')
  })
})

const contrlHarness = String.raw`
import ast, copy, hashlib, json, pathlib, re, sys, tempfile, textwrap, types
case=json.loads(sys.argv[1]);repo=pathlib.Path.cwd()
lines=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read'](repo).splitlines()
start=next(i for i,line in enumerate(lines) if 'cat > "$DB01_PRIVATE/qualify-current-guards.py"' in line)+1
end=next(i for i in range(start,len(lines)) if lines[i].strip()=='PY')
tree=ast.parse(textwrap.dedent('\n'.join(lines[start:end])))
required={'blocks','current_contrl_source_spec','current_contrl_catalog','apply_current_contrl_source'}
dependency_names={'sc046_dependencies','current_reader_dependencies','dependency_extracts'}
dependency_items=[]
if case.get('phase'):
 required.add('apply_qualified_dependencies')
 dependency_values={n.targets[0].id:ast.literal_eval(n.value) for n in tree.body
   if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id in dependency_names}
 dependency_items=([{'path':path,'sha256':digest} for path,digest in dependency_values['sc046_dependencies'].items()]
   +dependency_values['current_reader_dependencies'])
nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in required]
if {n.name for n in nodes}!=required:
 print(json.dumps({'error':'db01_current_contrl_source_installer_missing','runs':0,'receipt':{}}));sys.exit(0)
donor='supabase/migrations/20261030130400_ediel_contrl_retained_source_linear.sql'
digest='118237935cf39160870272f9a8fc384a435218613309994294793bfe416c2f75'
pre='142f25b2cfdb260e7183a2ceb5fcb309498bd0bc9b86ce297738743f9434707e'
post='e1ce86e1838a96ecb8b17b70c32c1b21e662ca37d173627a9722f6b76ca00ffa'
schema=sys.argv[2]
sha=lambda value:hashlib.sha256(value.encode() if isinstance(value,str) else value).hexdigest()
def fail(message):raise RuntimeError(message)
before={'oid':'12345','metadata_sha256':'a'*64,'body_sha256':pre}
after={**before,'body_sha256':post}
if case.get('preimageDrift'):before['body_sha256']='0'*64
if case.get('metadataShape'):before['metadata_sha256']='invalid'
if case.get('postimageDrift'):after['body_sha256']='0'*64
if case.get('metadataDrift'):after['metadata_sha256']='b'*64
if case.get('oidDrift'):after['oid']='54321'
runs=[];queries=[];events=[];forward_items=[];dependency_input_hashes=[]
if case.get('phase'):
 source=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read'](repo)
 initial=ast.parse(textwrap.dedent(source.split("python3 - <<'PY'\n",1)[1].split('\n          PY',1)[0]))
 declaration=next(n for n in initial.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='current_read_manifest' for t in n.targets))
 forward_items=ast.literal_eval(declaration.value)
def sql(query):
 queries.append(query)
 if case.get('missingCatalog') and len(queries)==1:return 'null'
 return json.dumps(before if len(queries)==1 else after)
def run(args,**kwargs):
 if case.get('phase') and 'input' in kwargs:
  item=dependency_items[len(dependency_input_hashes)]
  assert args==['psql','postgresql://postgres:postgres@127.0.0.1:54322/postgres','-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose']
  assert kwargs['timeout']==120
  digest=sha(kwargs['input'])
  assert digest==item.get('installed_sql_sha256',item['sha256'])
  dependency_input_hashes.append(digest)
  events.append(item['path'].split('/')[-1].split('_')[0])
  return types.SimpleNamespace(returncode=0)
 if case.get('phase') and args[-1]!=str(root/donor):
  item=next(item for item in forward_items if str(root/item['path'])==args[-1])
  assert sha((root/item['path']).read_bytes())==item['sha256'];events.append('legacy-forward')
  return types.SimpleNamespace(returncode=0)
 assert args==['psql','postgresql://postgres:postgres@127.0.0.1:54322/postgres','-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-f',str(root/donor)]
 events.append('contrl')
 runs.append({'sqlSha256':sha((root/donor).read_bytes()),'timeout':kwargs.get('timeout')})
 if case.get('unknownOutcome'):raise TimeoutError('synthetic opaque outcome')
 return types.SimpleNamespace(returncode=17 if case.get('ddlFailure') else 0)
with tempfile.TemporaryDirectory(prefix='db01-current-contrl-unit-') as folder:
 root=pathlib.Path(folder);private=root/'private';private.mkdir();receipt_path=private/'receipt.json'
 for name in [donor,*[item['path'] for item in forward_items+dependency_items]]:
  target=root/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((repo/name).read_bytes())
 schema_file=root/'supabase/schema.sql'
 schema_file.parent.mkdir(parents=True,exist_ok=True)
 schema_file.write_bytes(sys.stdin.buffer.read())
 blobs={donor:{'mode':'100644','git_blob_oid':'5855a585e4fedfbd13122471e77baff118224a7d','sha256':digest},'supabase/schema.sql':{'sha256':schema}}
 for item in dependency_items:blobs[item['path']]={'sha256':item['sha256']}
 if case.get('fileDrift'):(root/donor).write_bytes((root/donor).read_bytes()+b'\n-- unqualified drift\n')
 if case.get('manifestDrift'):blobs[donor]['sha256']='0'*64
 if case.get('schemaDrift'):blobs['supabase/schema.sql']['sha256']='0'*64
 if case.get('schemaFileDrift'):(root/'supabase/schema.sql').write_bytes((root/'supabase/schema.sql').read_bytes()+b'\n-- drift\n')
 receipt={'checkout_sha':'synthetic-head','root_source':{'blobs':blobs}}
 namespace={'hashlib':hashlib,'json':json,'re':re,'sha':sha,'fail':fail,'root':root,'private':private,'receipt':receipt,'receipt_path':receipt_path,'url':'postgresql://postgres:postgres@127.0.0.1:54322/postgres','sql':sql,'subprocess':types.SimpleNamespace(run=run)}
 exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-contrl-source-installer>','exec'),namespace)
 namespace['expected']=namespace['blocks']((root/'supabase/schema.sql').read_bytes().decode())
 error=None
 try:
  if case.get('phase'):
   receipt['current_database_basis']={'forwards':forward_items}
   namespace.update(sys=sys,forward_prerequisites={},apply_current_api_projection=lambda:events.append('api'),
                    apply_s01_current_source=lambda:events.append('s01'),
                    apply_current_guard_donors=lambda:events.append('guard-donors'),
                    apply_provider_status_donor=lambda:events.append('provider-status'),
                    apply_current_declaration_guard_body=lambda:events.append('declaration-guard-body'),**dependency_values)
   profile=[n for n in tree.body if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name)
    and n.targets[0].id in {'declaration_guard_capture','declaration_guard_schema','corrected_sources_schema'}]
   assert len(profile)==3
   namespace['schema_source']=schema_file.read_text()
   modes=next(n for n in tree.body if isinstance(n,ast.If) and ast.unparse(n.test)=="mode == 'before'")
   phase=modes.orelse[0];assert ast.unparse(phase.test)=="mode == 'forwards'"
   exec(compile(ast.Module(body=profile+phase.body,type_ignores=[]),'<actual-forwards-phase>','exec'),namespace)
  else:namespace['apply_current_contrl_source']()
 except Exception as e:error=str(e)
 print(json.dumps({'error':error,'runs':len(runs),'executions':runs,'queries':queries,'events':events,'receipt':receipt}))
`
type ContrlResult = {
  error: string | null; runs: number; executions: Array<{sqlSha256: string; timeout: number}>; queries: string[]; events: string[];
  receipt: {current_contrl_source_install?: {status: string; exit_code?: number; native_or_approval_credit: boolean}};
}
const contrlFixtureSchema = readDb01ContrlSchemaCapture()

function contrlProbe(
  input: Record<string, unknown> = {}, schema = contrlFixtureSchema, schemaSha256 = db01ContrlSchemaSha256,
): ContrlResult {
  return JSON.parse(execFileSync('python3', ['-c', contrlHarness, JSON.stringify(input), schemaSha256], {
    input: schema, encoding: 'utf8', timeout: 10_000,
  }))
}
describe('DB01 current CONTRL source installation on the historical qualified capture', () => {
  it('runs the preserved sixteen forwards and API/S01 sources before the exact current CONTRL installation', () => {
    const result = contrlProbe({phase: true})
    expect(result.error).toBeNull()
    expect(result.events).toEqual([
      ...Array(16).fill('legacy-forward'), 'api',
      '20261013141048', '20261014211648', '20261015003736', 's01', 'contrl',
      '20261123195200', '20261123195300', '20261123200100', '20261123201900', '20261123203100',
      '20261123204302', '20261123204304', '20261123204310', '20261123210700', '20261123210800',
      '20261123212600', '20261123212700', '20261123212800', '20261123215300', '20261123215400',
      '20261123222200', '20261124012100', '20261124021000', '20261124023900', '20261124055200',
      // S1-E (PR #1331) send gate and normalised identity, before the guard donors.
      '20261208550000', '20261208560000',
      // Train #1362 writer dependencies: duplicate SG3 per object, Z14 holiday shift, TF-15.
      '20261212200100', '20261212300100', '20261212300300',
      // Guard dependencies: Z03C (context_v1) and Z13 (evaluate_request_period_v1).
      '20261213100000', '20261213100300',
      // customer_protected_identities, read by lib/cis/db-shared.ts.
      '20261213100100', '20261213104100',
      // customer_legal_records, written by the national rescission fixture.
      '20261212510000',
      // The inbound split child RPC, reached through the national rescission fixture.
      '20261213200100',
      // ediel_rule_log_measurements (bounded table/RLS prefix), read by lib/ediel/db.ts.
      '20261213510000',
      // Decision table of the current selection_v1 guard body and the grid binding columns of
      // customer_protected_identities (bounded prefixes).
      '20261223340000', '20261223500000',
      // The disconnection review (C01/C05) which the national rescission fixture records through the
      // production writer: table, rule column, assessment columns, final writer, nullable municipality.
      '20261222200000', '20261222200100', '20261222200400', '20261223560000', '20261223800000',
      // The protection class of customer_protected_identities (bounded extract), read by lib/cis/db-shared.ts.
      '20261226600000',
      // The reception receipts read by the guard body committed_supply_receptions_v1 (bounded extract).
      '20261227000000',
      // The registered rescission's event type, and the tables and columns of the registered basis (bounded extracts).
      '20261221200000',
      '20261226700000',
      // The tables read by the wrong recipient guards: ediel_agt_readiness with its portal columns, and the erasure receipts.
      '20261202061200', '20261226400000', '20261227300000',
      // The tables read by the corrected customer source guards, and the current approval constraint of ediel_agt_readiness.
      '20261230800000', '20261231000000', '20261231870000',
      // The rule register with its last edition, and the tables and columns read by the guards of collections 10 and 11.
      '20261208610000', '20261231800000', '20261208700000', '20261230600000', '20261229000000', '20261229500000',
      '20261223400000', '20261211000500', '20261231884000', '20261208722000', '20270103150000', '20270103400000',
      // The disconnection review as the shared fixture writes and reads it now.
      '20270120280000', '20270120280001',
      // The column and the two tables read by the guards of collection 12.
      '20261208802000', '20270120541600', '20270120566001',
      // The prepared readings and the index of the answer review task, read by the guards of collection 13.
      '20270120602000',
      // The proofs of imported agreements and the first use of a sender's numbers, read by the guards of collection 14.
      '20270120633001', '20270120638001',
      // S mode of energy sharing, the attestations and the requeues of one file, read by the guards of collection 15.
      '20261222100000', '20261222100100', '20270120430000', '20270120655001', '20270120665001', '20270120678001',
      // The preview, the file decisions, the plans and the electricity sources read by the guards of collection 16.
      '20270120679240', '20270120679241', '20270120679242', '20270120679246',
      // The chosen answers read by one guard of collection 17.
      '20270120680540',
      'guard-donors', 'provider-status',
    ])
    expect(result.runs).toBe(1)
    expect(result.receipt.current_contrl_source_install?.status).toBe('PASS')
  })
  it('installs the three bounded prefixes on the preceding capture with the exact ROOT table columns', async () => {
    const workflow = readDb01Workflow()
    const release = readFileSync('supabase/migrations/20261223340000_ediel_held_packaging_contrl_release.sql', 'utf8')
    const binding = readFileSync('supabase/migrations/20261223500000_customer_protected_identity_grid_binding.sql', 'utf8')
    const protection = readFileSync('supabase/migrations/20261226600000_protected_person_across_merged_cards.sql', 'utf8')
    const prefixes = [release.slice(0, release.indexOf('\nINSERT INTO public.platform_table_classification')),
      binding.slice(binding.indexOf('ALTER TABLE public.customer_protected_identities\n  ADD COLUMN grid_owner_id'), binding.indexOf('\n-- The existing site flag stops')),
      protection.slice(protection.indexOf('ALTER TABLE public.customer_protected_identities\n  ADD COLUMN protection_class'), protection.indexOf('\n\nUPDATE public.permissions SET name'))]
      .map((sql) => `BEGIN;\n${sql}\nCOMMIT;`)
    for (const sql of prefixes) expect(workflow).toContain(`'installed_sql_sha256': '${createHash('sha256').update(sql).digest('hex')}'`)
    const tables = ['ediel_packaging_contrl_releases', 'customer_protected_identities']
    const columns = async (db: PGlite) => (await db.query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY ($1) ORDER BY 1, 2`, [tables])).rows
    const selection = readFileSync('supabase/schema.sql', 'utf8').match(/^CREATE FUNCTION gridex_unattributed_intake\.selection_v1\([\s\S]*?^END \$\$;/m)![0]
    const [before, root] = [await createFullCanonicalDatabase('f35faac22d84ae4fad09744bc047f95af2d21fed'), await createFullCanonicalDatabase()]
    try {
      const decision = `SELECT EXISTS(SELECT FROM public.ediel_packaging_contrl_releases) AS decided`
      // 20270103150000: a file with several messages is selected for its technical answer without the release decision. The table is
      // still installed, for the release of the contents.
      expect(selection).not.toContain('ediel_packaging_contrl_releases')
      expect(selection).toContain("IF messages<1 OR messages=1 AND p.message_family NOT IN('PRODAT','UTILTS')\n  AND NOT gridex_unattributed_intake.repeats_file_v1(m.match_payload,p.raw_payload) THEN RETURN false;END IF;")
      await expect(before.query(decision)).rejects.toThrow('does not exist')
      for (const sql of prefixes) await before.exec(sql)
      await before.exec(selection.replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION '))
      expect((await before.query(decision)).rows).toEqual([{ decided: false }])
      expect(await columns(before)).toEqual(await columns(root))
      expect((await columns(root)).length).toBeGreaterThan(20)
    } finally { await before.close(); await root.close() }
  }, 240_000)
  it('installs the extracted tables and the new guards on the capture before them exactly as in ROOT', async () => {
    // The workflow's own statement bounds and its own ordered guard statements.
    const plan = JSON.parse(execFileSync('python3', ['-c', String.raw`
import hashlib,json,os,pathlib,tempfile,textwrap
s=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read']()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
source=pathlib.Path('supabase/schema.sql').read_bytes().decode()
with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
tables=[]
for name in ['supply_reception','supplier_termination_anchor','registered_supply_basis','wrong_recipient_erasure','held_permission_answer','close_history_permission',*(['energy_sharing_v_requests', 'production_direction_and_consumption_link', 'production_receipt_obligation', 'grant_revocation_legal_time', 'permission_day_boundary_and_erasure', 'production_evidence_sources', 'transport_agent_agreement', 'file_contrl_every_family', 'z03h_bilateral_agreement'] if e['collection11_schema'] else []),*(['requeue_wire_references', 'late_supply_ground', 'prodat_renew_unsent_header'] if e['collection12_schema'] else []),*(['ediel_prodat_receive_every_subtype'] if e['collection13_schema'] else []),*(['imported_contract_pdf_archive', 'utilts_received_sender_history'] if e['collection14_schema'] else []),*(['sharing_repeats', 'production_attestation', 'requeue_keeps_origin', 'e66_answers_per_series'] if e['collection15_schema'] else []),*(['answer_grid_owner'] if e['collection17_schema'] else [])]:
  item,=[x for x in e['current_reader_dependencies'] if name in x['path']]
  text=pathlib.Path(item['path']).read_text()
  assert hashlib.sha256(text.encode()).hexdigest()==item['sha256']
  parts=[]
  for a,b in e['dependency_extracts'][item['path']]:
    assert text.count(a)==1
    i=text.index(a);parts.append(text[i:text.index(b,i)])
  sql='BEGIN;\n'+'\n'.join(parts)+'\nCOMMIT;'
  assert hashlib.sha256(sql.encode()).hexdigest()==item['installed_sql_sha256']
  tables.append(sql)
if e['collection15_schema']:
  # The tables which the workflow installs in the guard transaction itself, after the mixed tables that they refer to.
  for name,bounds in e['current_guard_tables'].items():
    text=(pathlib.Path('supabase/migrations')/name).read_text()
    assert hashlib.sha256(text.encode()).hexdigest()==e['current_guard_donors'][name]
    for a,b in bounds:
      assert text.count(a)==1
      i=text.index(a);tables.append(text[i:text.index(b,i)])
altered=[]
if e['collection16_schema']:
  # The bounded table changes which the workflow installs in the guard transaction itself.
  for name,a,b in [('20270120679287_company_brp_national.sql', 'ALTER TABLE gridex_brp_changes.registry_registrations\n', '\n\n-- Den godkända raden'), ('20270120679300_e66_single_series_rejection.sql', 'ALTER TABLE gridex_e66_intake.registration_rejections\n', '\n\n-- The reply says exactly'), *([('20270120680636_chosen_balance_responsible.sql', 'ALTER TABLE gridex_brp_changes.registry_registrations\n', '\n\n-- Ett val som gäller vid')] if e['collection19_schema'] else [])]:
    text=(pathlib.Path('supabase/migrations')/name).read_text()
    assert hashlib.sha256(text.encode()).hexdigest()==e['current_guard_donors'][name] and text.count(a)==1
    i=text.index(a);altered.append(text[i:text.index(b,i)])
# The ROOT body of the declaration guard is a step of its own, after the forward that creates the function (ediel-db01-forward-order.test.ts).
root_body=[e['expected'][e['declaration_guard_function']].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)] if e['corrected_sources_schema'] else []
assert not any('.reject_overlapping_declaration_v1(' in g for g in e['current_guard_replacements']())
print(json.dumps({'reception':e['supply_reception_schema'],'basis':e['registered_basis_schema'],'recipient':e['wrong_recipient_schema'],'corrected':e['corrected_sources_schema'],'replies':e['reply_routes_schema'],'collection11':e['collection11_schema'],'collection12':e['collection12_schema'],'collection13':e['collection13_schema'],'collection14':e['collection14_schema'],'collection15':e['collection15_schema'],'collection16':e['collection16_schema'],'collection17':e['collection17_schema'],'collection18':e['collection18_schema'],'collection19':e['collection19_schema'],'collection20':e['collection20_schema'],'altered':altered,
  # The rule register exists in this capture. Its last edition is complete in itself.
  'edition':pathlib.Path('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql').read_text(),'tables':tables,'guards':e['current_guard_replacements']()+root_body}))`], { encoding: 'utf8', maxBuffer: 32 << 20 })) as { reception: boolean; basis: boolean; recipient: boolean; corrected: boolean; replies: boolean; collection11: boolean; collection12: boolean; collection13: boolean; collection14: boolean; collection15: boolean; collection16: boolean; collection17: boolean; collection18: boolean; collection19: boolean; collection20: boolean; altered: string[]; edition: string; tables: string[]; guards: string[] }
    if (!plan.reception) return
    const tables = ['gridex_received_sources.supply_reception_receipts', ...(plan.basis ? ['public.customer_contract_events',
      'gridex_brp_changes.registry_grounds', 'gridex_brp_changes.registry_registrations', 'gridex_brp_changes.registry_registration_reviews',
      'gridex_supply_rescission.mandates', 'gridex_supply_rescission.reviews'] : []),
      ...(plan.recipient ? ['gridex_unattributed_intake.wrong_recipient_erasures', 'gridex_unattributed_intake.wrong_recipient_erasure_failures'] : []),
      ...(plan.corrected ? ['gridex_received_sources.permission_held_answer_receipts', 'public.ediel_history_permission_local_closures'] : []),
      ...(plan.collection11 ? ['public.energy_sharing_service_links', 'gridex_unattributed_intake.repeated_files',
        'gridex_bilateral_prodat.start_h_decisions', 'gridex_ediel_readiness.platform_evidence'] : []),
      ...(plan.collection12 ? ['gridex_regulated_supply.late_links', 'gridex_ediel_header_negative_birth.renewals'] : []),
      ...(plan.collection13 ? ['gridex_utilts_binding.prepared_readings'] : []),
      ...(plan.collection14 ? ['gridex_contract_archive.imported_pdf_proofs', 'gridex_utilts_issuer.first_number',
        'gridex_utilts_issuer.receipt_authority', 'gridex_utilts_issuer.mail_assessment'] : []),
      ...(plan.collection17 ? ['public.ediel_answer_choices'] : []),
      ...(plan.collection20 ? ['gridex_received_sources.initial_meter_exchanges', 'gridex_outbound_pause.state', 'gridex_outbound_pause.history'] : []),
      ...(plan.collection15 ? [
        'gridex_utilts_binding.kept_readings',
        'gridex_ediel_readiness.production_attestations',
        'gridex_ediel_transport.same_file_requeues_v1',
        'gridex_e66_intake.point_deliveries',
        'gridex_e66_intake.point_replaced_hours',
        'gridex_e66_intake.point_request_basis',
        'gridex_e66_intake.replaced_deliveries',
        'gridex_e66_intake.delivery_decisions',
        'gridex_e66_intake.received_deliveries',
      ] : [])]
    const shape = async (db: PGlite) => (await db.query(`
      WITH t AS (SELECT name, name::regclass AS oid FROM unnest($2::text[]) name)
      SELECT 'column' AS kind, t.name || '.' || a.attname AS name, concat_ws(' ', a.attnum, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)) AS definition
        FROM t JOIN pg_attribute a ON a.attrelid = t.oid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attnum > 0 AND NOT a.attisdropped
      UNION ALL SELECT 'constraint', t.name || ' ' || conname, pg_get_constraintdef(c.oid) || ' ' || convalidated FROM t JOIN pg_constraint c ON c.conrelid = t.oid
      UNION ALL SELECT 'index', t.name || ' ' || i.indexrelid::regclass, pg_get_indexdef(i.indexrelid) FROM t JOIN pg_index i ON i.indrelid = t.oid
      UNION ALL SELECT 'trigger', t.name || ' ' || tgname, pg_get_triggerdef(g.oid) FROM t JOIN pg_trigger g ON g.tgrelid = t.oid WHERE NOT tgisinternal
      -- The column which 20261208802000 adds to the message table, with its foreign key and index.
      UNION ALL SELECT 'requeue', attname::text, concat_ws(' ', format_type(atttypid, atttypmod), attnotnull) FROM pg_attribute
        WHERE attrelid = 'public.ediel_messages'::regclass AND attname = 'requeue_of_message_id' AND 'gridex_regulated_supply.late_links' = ANY ($2)
      UNION ALL SELECT 'requeue', conname::text, pg_get_constraintdef(oid) FROM pg_constraint
        WHERE conrelid = 'public.ediel_messages'::regclass AND pg_get_constraintdef(oid) LIKE '%requeue_of_message_id%' AND 'gridex_regulated_supply.late_links' = ANY ($2)
      UNION ALL SELECT 'requeue', indexname::text, indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'ediel_messages' AND indexdef LIKE '%requeue_of_message_id%' AND 'gridex_regulated_supply.late_links' = ANY ($2)
      -- What 20270120602000 brings: an unlogged table which only the closed functions use, and the index of the answer review task.
      UNION ALL SELECT 'prepared', 'persistence and owner access', concat_ws(' ', relpersistence, has_table_privilege('gridex_ediel_retention_owner', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')) FROM t JOIN pg_class c ON c.oid = t.oid
        WHERE t.name = 'gridex_utilts_binding.prepared_readings'
      UNION ALL SELECT 'prepared', indexname::text, indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND indexname = 'customer_operation_tasks_ediel_answer_review_uidx' AND 'gridex_utilts_binding.prepared_readings' = ANY ($2)
      UNION ALL SELECT 'prepared', 'schema access', has_schema_privilege('gridex_ediel_retention_owner', 'gridex_utilts_binding', 'USAGE')::text
        WHERE 'gridex_utilts_binding.prepared_readings' = ANY ($2)
      -- What 20270120638001 adds beside its tables: the sender checks of a mail, and the triggers that keep and fill.
      UNION ALL SELECT 'issuer', attname::text, concat_ws(' ', format_type(atttypid, atttypmod), attnotnull) FROM pg_attribute
        WHERE attrelid = 'public.inbound_email_messages'::regclass AND attname = 'sender_checks' AND 'gridex_utilts_issuer.first_number' = ANY ($2)
      UNION ALL SELECT 'issuer', tgname::text, pg_get_triggerdef(oid) FROM pg_trigger
        WHERE tgname IN ('keep_imap_sender_checks', 'remember_registered', 'remember_utilts_receipt') AND 'gridex_utilts_issuer.first_number' = ANY ($2)
      UNION ALL SELECT 'issuer', 'schema access', has_schema_privilege('gridex_ediel_retention_owner', 'gridex_contract_archive', 'USAGE')::text
        WHERE 'gridex_utilts_issuer.first_number' = ANY ($2)
      -- The points of a request in S mode, the only one of its extracts which this capture lacks.
      UNION ALL SELECT 'sharing', attname::text, concat_ws(' ', format_type(atttypid, atttypmod), attnotnull) FROM pg_attribute
        WHERE attrelid = 'public.ediel_energy_sharing_s_requests'::regclass AND attname = 'request_points' AND 'gridex_ediel_readiness.production_attestations' = ANY ($2)
      UNION ALL SELECT 'rls', t.name, concat_ws(' ', relrowsecurity, relforcerowsecurity) FROM t JOIN pg_class c ON c.oid = t.oid
      UNION ALL SELECT 'table grant', t.name || ' ' || r, has_table_privilege(r, t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')::text
        FROM t CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) r
      UNION ALL SELECT 'guard', p.oid::regprocedure::text, pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
        WHERE s.nspname || '.' || p.proname = ANY ($1)
      UNION ALL SELECT 'guard grant', p.oid::regprocedure::text || ' ' || r, has_function_privilege(r, p.oid, 'EXECUTE')::text FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
        CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role', 'gridex_ediel_retention_owner']) r WHERE s.nspname || '.' || p.proname = ANY ($1)
      UNION ALL SELECT 'schema grant', r, concat_ws(' ', has_schema_privilege(r, 'gridex_unattributed_intake', 'USAGE'), has_schema_privilege(r, 'public', 'CREATE'))
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'gridex_ediel_retention_owner']) r
      UNION ALL SELECT 'guard owner', p.oid::regprocedure::text, pg_get_userbyid(p.proowner)::text FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
        WHERE s.nspname || '.' || p.proname = ANY ($1)
      -- A constraint and its backing index share both kind and name. Compare both definitions in a stable order.
      ORDER BY 1, 2, 3`, [names, tables])).rows as Array<{ kind: string }>
    const names = ['gridex_received_sources.committed_supply_receptions_v1', 'gridex_service_permission.message_may_have_left_v1',
      'gridex_service_permission.termination_refused_v1', 'gridex_service_permission.z13_covering_v1', 'gridex_service_permission.z13_sites_covered_v1',
      'gridex_ediel_ack_guide.require_before_prodat_scope_v1', 'gridex_received_sources.prodat_structural_response_v1',
      'public.ediel_require_prodat_bilateral_positive_source_v1', 'public.ediel_require_recorded_prodat_bilateral_ack_source_v1',
      'gridex_service_permission.context_source_base_v1', 'gridex_service_permission.require_original_source_current_v1',
      ...(plan.basis ? [
        'gridex_brp_changes.registered_ground_v1', 'gridex_brp_changes.registered_point_direction_v1', 'gridex_supply_rescission.calendar_cutoff_v1',
        'gridex_supply_rescission.original_may_be_sent_v1', 'gridex_brp_sources.registry_basis_v1', 'gridex_brp_changes.registered_brp_v1',
        'public.gridex_rescission_bars_v1', 'gridex_supply_rescission.termination_blocks_v1', 'gridex_supply_rescission.registered_source_v1',
        'gridex_supply_rescission.source_basis_v1', 'gridex_ai_processing.header_tenant_basis_v1', 'gridex_ai_processing.header_company_basis_v1',
        'gridex_brp_changes.supply_network_v1', 'gridex_brp_changes.registered_contract_brp_v1', 'gridex_brp_declaration_intake.scope_v1',
        'gridex_brp_sources.new_supply_source_v1', 'gridex_contract_source_intake.registered_v1', 'gridex_contract_source_intake.receipt_v1',
        'gridex_contract_source_intake.scope_v1', 'gridex_metering_method_changes.contract_request_basis_v1',
        'gridex_received_sources.switch_brp_source_basis_v1', 'gridex_supply_rescission.other_original_v1',
        'gridex_supply_rescission.send_day_block_v1', 'gridex_supply_rescission.mandate_current_v1',
      ] : []),
      ...(plan.recipient ? [
        'gridex_unattributed_intake.same_org_number_v1', 'gridex_unattributed_intake.own_party_v1', 'gridex_unattributed_intake.encoded_wire_view_v1',
        'gridex_unattributed_intake.is_wrong_recipient_erasure_v1', 'gridex_ediel_common_header.assert_ack_v1',
        'gridex_ediel_common_header.require_current_scope_v1', 'gridex_unattributed_intake.selection_v1',
        'public.ediel_is_qualified_retention_transition_v1',
      ] : []),
      ...(plan.corrected ? [
        'gridex_service_permission.history_closed_locally_v1', 'gridex_ediel_retention.contract_copy_preparation_intact_v1',
        'gridex_customer_masterdata.declaration_at_v1', 'gridex_customer_masterdata.replaced_from_v1',
        'gridex_customer_masterdata.stopped_from_v1', 'gridex_customer_masterdata.sent_basis_v1',
        'gridex_contract_source_intake.claims_valid_v1', 'gridex_customer_masterdata.reject_overlapping_declaration_v1',
        'gridex_customer_masterdata.basis_v1', 'gridex_customer_masterdata.require_current_v1',
        'gridex_customer_masterdata.bind_original_v1', 'gridex_customer_masterdata.prelock_message_v1',
        'gridex_switch_cancellations.prelock_customer_source_v1', 'gridex_switch_cancellations.customer_source_v1',
        'gridex_received_sources.committed_permission_effects_v1', 'gridex_ediel_ack_replay.prodat_permission_scope_projection_v2',
      ] : []),
      ...(plan.replies ? [
        'gridex_ediel_technical_ack.reply_family_v1', 'gridex_ediel_technical_ack.reply_route_current_v1',
        'gridex_ediel_technical_ack.reply_reference_matches_v1', 'gridex_ediel_technical_ack.select_configured_reply_route_v2',
        'gridex_ediel_ack_replay.create_scope_v2',
      ] : []),
      ...(plan.collection11 ? [
        'gridex_bilateral_prodat.ground_current_v1', ...(plan.collection12 ? [] : ['gridex_bilateral_prodat.guide_applies_v1']),
        'gridex_bilateral_prodat.own_source_capability_v1', 'gridex_bilateral_prodat.own_z05lk_v1',
        'gridex_bilateral_prodat.recorded_closure_end_current_v1', 'gridex_bilateral_prodat.recorded_profile_authority_v1',
        'gridex_bilateral_prodat.scope_v1', 'gridex_bilateral_prodat.sent_start_h_v1',
        'gridex_bilateral_prodat.start_h_approved_v1', 'gridex_bilateral_prodat.start_h_recorded_v1',
        'gridex_bilateral_prodat.start_h_source_v1', 'gridex_business_expectations.close_rejected_z01_request_v1',
        'gridex_business_expectations.reconcile_before_supply_rescission_v1', 'gridex_business_expectations.z01_object_refusal_v1',
        'gridex_ediel_ack_replay.capture_positive_service_scope_v1', 'gridex_ediel_ack_replay.current_service_grant_set_v2',
        'gridex_ediel_ack_replay.read_exact_v2', 'gridex_ediel_ack_replay.require_positive_service_scope_v1',
        'gridex_ediel_ack_replay.require_response_service_actor_v1', 'gridex_ediel_duplicate_responses.read_business_original_v1',
        'gridex_ediel_duplicate_responses.require_response_read_actor_v1', 'gridex_ediel_header_negative_birth.application_actor_role_v1',
        'gridex_ediel_header_negative_birth.application_process_v1', 'gridex_ediel_header_negative_birth.classify_v1',
        'gridex_ediel_header_negative_birth.family_basis_v1', 'gridex_ediel_header_negative_birth.reply_application_v1',
        'gridex_ediel_header_negative_birth.require_fresh_reply_process_v1', 'gridex_ediel_header_negative_birth.source_matches_v1',
        'gridex_ediel_header_negative_birth.source_wire_v1', 'gridex_ediel_readiness.approved_actor_tests_v1',
        'gridex_ediel_readiness.current_portal_identity_v1', 'gridex_ediel_readiness.evidence_summary_v1',
        'gridex_ediel_readiness.is_portal_lapse_source_v1', 'gridex_ediel_readiness.last_portal_lapse_v1',
        'gridex_ediel_readiness.mail_address_v1', 'gridex_ediel_readiness.measure_tenant_integrity_v1',
        'gridex_ediel_readiness.new_business_gate_enabled_v1', 'gridex_ediel_readiness.new_business_role_v1',
        'gridex_ediel_readiness.new_business_status_v1', 'gridex_ediel_readiness.portal_evidence_identity_v1',
        'gridex_ediel_readiness.portal_identity_changes_v1', 'gridex_ediel_readiness.portal_identity_gaps_v1',
        'gridex_ediel_readiness.portal_lapses_v1', 'gridex_ediel_readiness.portal_retest_until_v1',
        'gridex_ediel_readiness.production_evidence_v1', 'gridex_ediel_readiness.scheduled_identity_changes_v1',
        'gridex_ediel_responses.agent_at_receipt_v1', 'gridex_ediel_responses.company_may_respond_v1',
        'gridex_ediel_rules.current_edition', 'gridex_ediel_rules.param',
        'gridex_ediel_services.late_value_scope_v1', 'gridex_ediel_services.local_stop_v1',
        'gridex_ediel_source_rules.prodat_send_edition_v1', 'gridex_ediel_source_rules.prodat_send_wire_v1',
        'gridex_ediel_technical_ack.envelope', 'gridex_ediel_technical_ack.file_mail_v1',
        'gridex_ediel_technical_ack.require_contrl_v1', 'gridex_ediel_technical_ack.require_current_endpoint_v1',
        'gridex_ediel_technical_ack.retained_source_v1', 'gridex_ediel_technical_ack.test_system_reply_route_v1',
        'gridex_received_sources.prodat_edition_received_v1', 'gridex_regulated_supply.ground_current_v1',
        'gridex_regulated_supply.ground_wire_current_v1', 'gridex_regulated_supply.received_ground_current_v1',
        'gridex_regulated_supply.received_object_hash_v1', 'gridex_regulated_supply.scope_v1',
        'gridex_service_permission.move_hold_v1', 'gridex_supply_rescission.outbound_source_capability_v1',
        'gridex_supply_rescission.scope_v1', 'gridex_unattributed_intake.claim_key_v1',
        'gridex_unattributed_intake.is_registered_v1', 'gridex_unattributed_intake.is_repeated_v1',
        'gridex_unattributed_intake.unregistered_tenantless_messages_v1', 'gridex_utilts_binding.area_product_v1',
        'gridex_utilts_binding.settlement_area_identity_v1', 'gridex_utilts_binding.settlement_area_item_matches_v1',
        'gridex_utilts_binding.stored_contract_v1', 'public.canonical_ediel_production_evidence_readiness',
        'public.canonical_tenant_operation_decision', 'public.ediel_permission_source_is_current_v1',
        'public.ediel_service_assignment_assessment_v1', 'public.gridex_z13_prior_purposes_v1',
      ] : []),
      ...(plan.collection12 ? [
        'gridex_ack_authority.prodat_envelope_edition_v1', 'gridex_ack_authority.prodat_original_edition_v1',
        'gridex_ack_authority.prodat_physical_receipt_v1', 'gridex_ack_authority.prodat_physical_scoped_outcomes_v1',
        'gridex_ack_authority.prodat_physical_source_projection_version_v1', 'gridex_ack_authority.source_match_v1',
        'gridex_ack_authority.wire_v1', 'gridex_bilateral_customer_sources.classified_source_claims_wallclock_v1',
        'gridex_bilateral_customer_sources.source_claims_v1', 'gridex_contract_source_intake.current_v1',
        'gridex_ediel_ack_guide.message_reference_profile_violation_v1', 'gridex_ediel_ack_guide.prodat_outcomes_v1',
        'gridex_ediel_ack_guide.prodat_outcomes_v2', 'gridex_ediel_ack_guide.prodat_wire_responses_v1',
        'gridex_ediel_ack_guide.require_prodat_scope_v1', 'gridex_ediel_ack_guide.unused_unh_violation_v1',
        'gridex_ediel_ack_guide.validate_before_registered_responses_v1', 'gridex_ediel_ack_guide.validate_prodat_planned_v1',
        'gridex_ediel_ack_replay.read_scope_v2', 'gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2',
        'gridex_ediel_header_negative_birth.assert_ack_v1', 'gridex_ediel_header_negative_birth.expired_v1',
        'gridex_ediel_header_negative_birth.ledger_v1', 'gridex_ediel_header_negative_birth.renew_v1',
        'gridex_ediel_header_negative_birth.reply_profile_v1', 'gridex_ediel_header_negative_birth.retired_outbox_v1',
        'gridex_ediel_header_negative_birth.same_decision_v1', 'gridex_ediel_inbound_context.derive_before_received_err_response_v1',
        'gridex_ediel_outbound_owner.prepare_before_fresh_ack_envelope_v1', 'gridex_ediel_responses.receipt_instant_v1',
        'gridex_ediel_responses.require_response_source_role_v1', 'gridex_ediel_source_rules.pack_effective_v1',
        'gridex_received_sources.lock_period_switch_v1', 'gridex_received_sources.permission_partition_wire_v1',
        'gridex_received_sources.planned_move_out_supply_window_v1', 'gridex_received_sources.received_prodat_spacing_v1',
        'gridex_received_sources.supply_wire_for_scope_v1', 'gridex_received_sources.technical_prodat_spacing_v1',
        'gridex_received_sources.validate_prodat_responses_v1', 'gridex_regulated_supply.late_link_matches_v1',
        'gridex_utilts_binding.stored_contract_tokens_v1', 'public.gridex_ediel_header_edition_expired_v1',
        'public.resolve_canonical_ediel_rule_pack',
      ] : []),
      ...(plan.collection13 ? [
        'gridex_bilateral_prodat.outbound_capability_v1', 'gridex_bilateral_prodat.start_h_replacement_v1',
        'gridex_bilateral_prodat.unsent_start_h_v1', 'gridex_e66_intake.request_upgrade_state_v1',
        'gridex_ediel_ack_guide.answer_groups_v1', 'gridex_ediel_ack_guide.bound_prodat_response_before_domain_effects_v1',
        'gridex_ediel_ack_guide.object_names_v1', 'gridex_ediel_ack_guide.objects_by_v1',
        'gridex_ediel_ack_replay.positive_service_scope_projection_v2', 'gridex_ediel_common_header.capture_source',
        'gridex_ediel_header_negative_birth.classify_subtypes_v1', 'gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1',
        'gridex_ediel_header_negative_birth.create_v1', 'gridex_ediel_header_negative_birth.first_subtype_group_v1',
        'gridex_ediel_header_negative_birth.subtype_evidence_v1', 'gridex_ediel_technical_ack.envelope_segments_v1',
        'gridex_received_sources.committed_supply_effects_v1', 'gridex_received_sources.normal_switch_wire_v1',
        'gridex_received_sources.open_object_selection_snapshot', 'gridex_received_sources.prodat_answer_obstacle_v1',
        'gridex_received_sources.prodat_installations_v1', 'gridex_received_sources.prodat_open_installations_v1',
        'gridex_received_sources.prodat_reason_allowed_v1', 'gridex_received_sources.record_prodat_answer_review_v1',
        'gridex_received_sources.supply_period_source_basis_v1', 'gridex_received_sources.supply_reception_objects_v1',
        'gridex_received_sources.supply_reception_period_v1', 'gridex_received_sources.supply_wire_from_segments_v1',
        'gridex_received_sources.supply_wire_v1', 'gridex_received_sources.supply_wires_for_scopes_v1',
        'gridex_received_sources.validate_prodat_application_v1', 'gridex_received_sources.wire_tokens_bounded_v1',
        'gridex_received_sources.z02_readable_wire_v1', 'gridex_utilts_binding.drop_prepared_reading_v1',
        'gridex_utilts_binding.prepare_message_v1', 'gridex_utilts_binding.prepare_readings_v1',
        'gridex_utilts_binding.prepared_reading_v1', 'gridex_utilts_binding.readings_key_v1',
        'gridex_utilts_binding.remember_reading_v1', 'gridex_utilts_binding.wire_tokens_by_split_v1',
        'gridex_utilts_binding.wire_tokens_v1',
      ] : []),
      ...(plan.collection14 ? [
        'gridex_contract_archive.imported_pdf_record_v1', 'gridex_utilts_issuer.observe_receipt_v1',
        'gridex_utilts_issuer.on_receipt_v1', 'gridex_utilts_issuer.read_before_registry_v1',
        'gridex_utilts_issuer.read_v1', 'gridex_utilts_issuer.remember_numbers_v1',
        'gridex_utilts_issuer.remember_registered_v1',
      ] : []),
      ...(plan.collection15 ? [
        'gridex_ack_authority.read_outbound_originals_v1', 'gridex_business_expectations.mutate_v1',
        'gridex_business_expectations.reanchor_after_resend_v1', 'gridex_e66_intake.decided_rejection_facet_v1',
        'gridex_e66_intake.is_historical_completion_v1', 'gridex_e66_intake.point_delivery_stored_v1',
        'gridex_e66_intake.point_request_v1', 'gridex_e66_intake.received_before_use_v1',
        'gridex_e66_metering_stage.current_application_of_v1', 'gridex_ediel_ack_guide.original_parties_v1',
        'gridex_ediel_duplicate_responses.check_business_original_v1', 'gridex_ediel_duplicate_responses.require_business_binding_v1',
        'gridex_ediel_outbound_owner.require_utilts_err_source_v1', 'gridex_ediel_readiness.attestable_identity_v1',
        'gridex_ediel_readiness.attestation_state_v1', 'gridex_ediel_readiness.has_production_role_v1',
        'gridex_ediel_readiness.keep_attestation_v1', 'gridex_ediel_readiness.platform_proof_v1',
        'gridex_ediel_readiness.portal_evidence_status_v1', 'gridex_ediel_services.sharing_grant_set_v1',
        'gridex_ediel_services.sharing_value_scope_v1', 'gridex_ediel_source_rules.require_v1',
        'gridex_ediel_technical_ack.answering_mailbox_v1', 'gridex_ediel_technical_ack.contrl_route_without_reference_v1',
        'gridex_ediel_transport.accepted_source_projection_current_v1', 'gridex_ediel_transport.confirmed_missing_at_v1',
        'gridex_ediel_transport.current_receipts_v1', 'gridex_ediel_transport.resend_pending_v1',
        'gridex_method_expectations.mutate_before_requested_method_original_v1', 'gridex_method_expectations.reanchor_after_resend_v1',
        'gridex_method_expectations.reconcile_v1', 'gridex_unattributed_intake.repeats_file_v1',
        'gridex_utilts_binding.application_normalized_hash_v1', 'gridex_utilts_binding.application_value_hash_v1',
        'gridex_utilts_binding.kept_reading_v1', 'gridex_utilts_binding.kept_version_v1',
        'gridex_utilts_binding.reader_version_v1', 'gridex_utilts_binding.require_positive_storage_authority_v1',
        'gridex_utilts_binding.series_of_v1', 'gridex_utilts_binding.series_tokens_v1',
        'gridex_utilts_binding.source_hash_v1', 'gridex_utilts_binding.supported_point_v1',
        'gridex_utilts_binding.use_kept_reading_v1', 'gridex_utilts_binding.validate_contract_base_v1',
        'gridex_utilts_binding.validate_contract_v1', 'gridex_utilts_binding.validate_decimal_source_v2',
        'gridex_utilts_issuer.require_first_effect_v1', 'public.gridex_ediel_accepted_transport_projection_v1',
        'public.gridex_ediel_smode_case_points_v1', 'public.gridex_ediel_smode_effective_v1',
        'public.gridex_ediel_smode_minute_v1', 'public.gridex_ediel_smode_now_v1',
      ] : []),
      ...(plan.collection16 ? [
        'gridex_brp_changes.match_national_source_v1', 'gridex_brp_changes.national_ground_v1',
        'gridex_brp_changes.registered_market_actor_v1', 'gridex_brp_changes.supply_registry_basis_v1',
        'gridex_brp_sources.candidate_v1', 'gridex_brp_sources.require_source_v1',
        'gridex_contract_source_intake.bound_v1', 'gridex_contract_source_intake.check_v1',
        'gridex_contract_source_intake.facts_v1', 'gridex_contract_source_intake.single_gap_v1',
        'gridex_ediel_header_negative_birth.create_utilts_missing_bgm_v1', 'gridex_ediel_header_negative_birth.is_bound_v1',
        'gridex_network_registry_sources.claims_v1', 'gridex_network_registry_sources.network_content_v1',
        'gridex_protected_customers.is_protected_v1', 'gridex_protected_customers.person_v1',
        'public.gridex_luhn_valid', 'public.gridex_supplier_switch_power_of_attorney_v1',
      ] : []),
      ...(plan.collection17 ? [
        'gridex_billing_source.ordinary_ended_supply_v1', 'gridex_ediel_answers.elsewhere_v1',
        'gridex_ediel_technical_ack.mirror_prodat_subaddress_v1',
      ] : []),
      ...(plan.collection18 ? ['gridex_utilts_binding.exact_keys_v1'] : []),
      ...(plan.collection19 ? ['gridex_brp_changes.chosen_ground_v1'] : []),
      ...(plan.collection20 ? [
        'gridex_billing_source.requested_end_before_z05_v1',
        'gridex_received_sources.initial_meter_receipt_v1',
        'public.gridex_outbound_paused_v1',
      ] : [])]
    const [before, root] = [await createFullCanonicalDatabase('5e1589d087d1c9b7272aff842d26d8d0adfc18a7'), await createFullCanonicalDatabase()]
    if (plan.collection17) {
      // This schema is new here too, and comes first of all.
      expect(plan.guards[0]).toBe('CREATE SCHEMA gridex_ediel_answers;')
    }
    if (plan.collection16) {
      // The workflow creates this schema and its only grant first, because BASE56 lacks it. The capture used here already has both.
      const owned = plan.guards.splice(plan.collection17 ? 1 : 0, 2)
      expect(owned).toEqual([expect.stringMatching(/^CREATE SCHEMA gridex_protected_customers;$/), expect.stringMatching(/^GRANT USAGE ON SCHEMA gridex_protected_customers TO \w+;$/)])
      expect((await before.query("SELECT 1 FROM pg_namespace WHERE nspname = 'gridex_protected_customers'")).rows).toHaveLength(1)
    }
    // The export has no owners. The retention owner owns this function, and its public_content_v1, in every real database.
    for (const db of [before, root]) {
      await db.exec(`ALTER FUNCTION public.ediel_is_qualified_retention_transition_v1(public.ediel_messages, public.ediel_messages) OWNER TO gridex_ediel_retention_owner;
        ALTER FUNCTION gridex_ediel_retention.public_content_v1(public.ediel_messages) OWNER TO gridex_ediel_retention_owner;
        ALTER SCHEMA gridex_ediel_retention OWNER TO gridex_ediel_retention_owner;`)
      if (plan.corrected && db === root) await db.exec('ALTER FUNCTION gridex_ediel_retention.contract_copy_preparation_intact_v1(uuid, uuid) OWNER TO gridex_ediel_retention_owner')
    }
    try {
      await expect(shape(before)).rejects.toThrow('does not exist')
      // The schema export switches body checks off. The workflow's own psql session has them on.
      await before.exec('SET check_function_bodies = on')
      // The export turns row_security off. A session starts with it on, and the retention owner's definition needs that.
      await before.exec('SET row_security = on')
      const [reception, terminated, registered, recipients, answered, closed, ...later] = plan.tables
      if (plan.collection11) {
        // The function of the earlier V requests comes first and needs the energy sharing links.
        await expect(before.exec(['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n'))).rejects.toThrow('energy_sharing_service_links')
        await before.exec('ROLLBACK')
        await before.exec(plan.edition)
        for (const sql of later) await before.exec(sql)
      }
      if (plan.corrected) {
        // The closure function comes first among the guards and needs its table.
        await expect(before.exec(['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n'))).rejects.toThrow('ediel_history_permission_local_closures')
        await before.exec('ROLLBACK')
        for (const sql of [answered, closed]) await before.exec(sql)
      }
      // Without the table the first statement that needs it stops the whole installation.
      await expect(before.exec(['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n'))).rejects.toThrow('supply_reception_receipts')
      await before.exec('ROLLBACK')
      const basis = [terminated, registered]
      await before.exec(reception)
      if (plan.basis) {
        // The guards of the registered basis need their columns too.
        await expect(before.exec(['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n'))).rejects.toThrow(plan.collection16 ? 'gridex_unattributed_intake.wrong_recipient_erasures' : /registration_id|direction/)
        await before.exec('ROLLBACK')
        for (const sql of basis) await before.exec(sql)
      }
      if (plan.recipient) {
        await expect(before.exec(['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n'))).rejects.toThrow('wrong_recipient_erasures')
        await before.exec('ROLLBACK')
        await before.exec(recipients)
      }
      for (const sql of plan.altered) await before.exec(sql)
      await before.exec(['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n'))
      // schema.sql is a dump: re-adding each check from its own deparsed text gives the same spelling as the dump.
      const checks = (await before.query(`SELECT conrelid::regclass::text AS target, quote_ident(conname) AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = ANY ($1::text[]::regclass[]) AND contype = 'c'`, [tables])).rows as Array<{ target: string; name: string; definition: string }>
      for (const { target, name, definition } of checks) {
        await before.exec(`ALTER TABLE ${target} DROP CONSTRAINT ${name}, ADD CONSTRAINT ${name} ${definition}`)
      }
      const installed = await shape(before)
      // The new business gate (2.4) belongs to its own migrations and is not part of these extracts: exactly its four triggers may differ, nothing else.
      const gate = ['cancel', 'insert', 'retype'].map((name) => `gate_${name}`).concat('waiting_closed')
        .map((name) => `public.customer_contract_events zzz_new_business_${name}`)
      const isGate = (row: { kind: string; name?: string }) => row.kind === 'trigger' && gate.includes(row.name ?? '')
      const current = await shape(root)
      expect(installed.filter(isGate)).toEqual([])
      expect(current.filter(isGate)).toHaveLength(gate.length)
      // A lookup index of 20270120340000 is not part of the extracts either. It changes no answer, and exactly this one may differ.
      const index = 'gridex_received_sources.supply_reception_receipts gridex_received_sources.supply_reception_company_facility_idx'
      const isIndex = (row: { kind: string; name?: string }) => row.kind === 'index' && row.name === index
      expect(installed.filter(isIndex)).toEqual([])
      expect(current.filter(isIndex)).toHaveLength(plan.collection11 ? 1 : 0)
      // The trigger that withdraws a sender approval with its test (20270120632001) is a later effect on the attestations, not read by a guard.
      const isWithdrawal = (row: { kind: string; name?: string }) => row.kind === 'trigger' && row.name === 'gridex_ediel_readiness.production_attestations withdraw_sender_test'
      expect(installed.filter(isWithdrawal)).toEqual([])
      expect(current.filter(isWithdrawal)).toHaveLength(plan.collection15 ? 1 : 0)
      // The trigger that closes a finished mail (20270120679321) is a later effect on the delivery decisions, not read by a guard.
      const isClosing = (row: { kind: string; name?: string }) => row.kind === 'trigger' && row.name === 'gridex_e66_intake.delivery_decisions close_finished_mail'
      expect(installed.filter(isClosing)).toEqual([])
      expect(current.filter(isClosing)).toHaveLength(plan.collection16 ? 1 : 0)
      expect(installed).toEqual(current.filter((row) => !isGate(row) && !isIndex(row) && !isWithdrawal(row) && !isClosing(row)))
      // Count every signature, including the additional overloads of names already checked.
      expect(installed.filter((row) => row.kind === 'guard')).toHaveLength(plan.collection20 ? 318 : plan.collection19 ? 315 : plan.collection18 ? 314 : plan.collection17 ? 313 : plan.collection16 ? 310 : plan.collection15 ? 292 : plan.collection14 ? 237 : plan.collection13 ? 230 : plan.collection12 ? 189 : plan.collection11 ? 146 : plan.replies ? 64 : plan.corrected ? 59 : plan.recipient ? 43 : plan.basis ? 35 : 11)
    } finally { await before.close(); await root.close() }
  }, 240_000)
  it('installs the readiness table and the wrong recipient guards on BASE56 itself with the exact ROOT columns, access and bodies', async () => {
    const plan = JSON.parse(execFileSync('python3', ['-c', String.raw`
import hashlib,json,os,pathlib,tempfile,textwrap
s=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read']()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
source=pathlib.Path('supabase/schema.sql').read_bytes().decode()
with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
spec,=e['forward_prerequisites'].values()
text=pathlib.Path(spec['donor']['path']).read_text();parts=[]
for a,b in spec['statements']:
  i=text.index(a);parts.append(text[i:text.index(b,i)+len(b)])
tables=['BEGIN;\n'+'\n'.join(parts)+'\nCOMMIT;\n']
assert hashlib.sha256(tables[0].encode()).hexdigest()==spec['sql_sha256']
for name in ['operations_tables_replay','new_business_gate','wrong_recipient_erasure',*(['held_permission_answer','close_history_permission','super_admin_approval'] if e['corrected_sources_schema'] else []),*(['file_contrl_every_family'] if e['collection11_schema'] else [])]:
  item,=[x for x in e['current_reader_dependencies'] if name in x['path']]
  sql=pathlib.Path(item['path']).read_text()
  assert hashlib.sha256(sql.encode()).hexdigest()==item['sha256']
  if item['path'] in e['dependency_extracts']:
    parts=[]
    for a,b in e['dependency_extracts'][item['path']]:
      assert sql.count(a)==1
      i=sql.index(a);parts.append(sql[i:sql.index(b,i)])
    sql='BEGIN;\n'+'\n'.join(parts)+'\nCOMMIT;'
    assert hashlib.sha256(sql.encode()).hexdigest()==item['installed_sql_sha256']
  tables.append(sql)
# The ROOT body of the declaration guard is a step of its own, after the forward that creates the function (ediel-db01-forward-order.test.ts).
root_body=[e['expected'][e['declaration_guard_function']].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)] if e['corrected_sources_schema'] else []
assert not any('.reject_overlapping_declaration_v1(' in g for g in e['current_guard_replacements']())
guards=e['current_guard_replacements']()+root_body
start=next((i for i,g in enumerate(guards) if '.same_org_number_v1(' in g),len(guards))
if e['collection11_schema']:
  # The functions which collections 10 and 11 bring into the scope, and their ACLs, need the schemas of later forwards. The test above
  # installs every one of them. Here they are left out, and the bodies which they share with the earlier scope are the current ones.
  at=lambda text:next(i for i,g in enumerate(guards) if text in g.split(' AS $')[0])
  # Collection 12 releases guide_applies_v1 and brings its own functions after the earlier ones: 80-1 and 36.
  first,last=(at('gridex_bilateral_prodat.scope_v1('),at('public.gridex_outbound_paused_v1(' if e['collection20_schema'] else 'gridex_ediel_technical_ack.mirror_prodat_subaddress_v1(' if e['collection17_schema'] else 'gridex_network_registry_sources.claims_v1(' if e['collection16_schema'] else 'public.gridex_ediel_accepted_transport_projection_v1(' if e['collection15_schema'] else 'gridex_utilts_issuer.read_v1(' if e['collection14_schema'] else 'gridex_utilts_binding.wire_tokens_v1(' if e['collection13_schema'] else 'public.resolve_canonical_ediel_rule_pack(')) if e['collection12_schema'] else (at('gridex_bilateral_prodat.guide_applies_v1('),at('gridex_utilts_binding.stored_contract_v1('))
  acl=next(i for i,g in enumerate(guards) if g.startswith('REVOKE ALL ON FUNCTION public.gridex_z13_prior_purposes_v1('))
  assert start<first<last<acl and last-first+1==(231 if e['collection20_schema'] else 228 if e['collection17_schema'] else 225 if e['collection16_schema'] else 209 if e['collection15_schema'] else 156 if e['collection14_schema'] else 153 if e['collection13_schema'] else 115 if e['collection12_schema'] else 80)
  guards=guards[:first]+guards[last+1:acl]+root_body
# The guards of both captures which exist in BASE56 or need nothing else than these tables.
scope=['gridex_unattributed_intake','gridex_ediel_common_header','gridex_ediel_retention_owner','gridex_customer_masterdata','gridex_switch_cancellations','contract_copy_preparation_intact_v1','history_closed_locally_v1']
print(json.dumps({'recipient':e['wrong_recipient_schema'],'tables':tables,
  'corrected':e['corrected_sources_schema'],
  'guards':[g for i,g in enumerate(guards) if (i>=start or 'history_closed_locally_v1' in g.split(' AS $')[0]) and (any(x in g for x in scope) or g=='RESET ROLE;')]}))`], { encoding: 'utf8', maxBuffer: 32 << 20 })) as { recipient: boolean; corrected: boolean; tables: string[]; guards: string[] }
    if (!plan.recipient) return
    const shape = async (db: PGlite) => (await db.query(`
      SELECT 'column' AS kind, a.attname::text AS name, concat_ws(' ', a.attnum, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)) AS definition
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = 'public.ediel_agt_readiness'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      UNION ALL SELECT 'constraint', conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.ediel_agt_readiness'::regclass
      UNION ALL SELECT 'trigger', tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid = 'public.ediel_agt_readiness'::regclass AND NOT tgisinternal
      UNION ALL SELECT 'policy', policyname, concat_ws(' ', permissive, roles, cmd, qual, with_check) FROM pg_policies WHERE tablename = 'ediel_agt_readiness'
      UNION ALL SELECT 'rls', relname, concat_ws(' ', relrowsecurity, relforcerowsecurity) FROM pg_class WHERE oid = 'public.ediel_agt_readiness'::regclass
      UNION ALL SELECT 'table grant', r, concat_ws(' ', has_table_privilege(r, 'public.ediel_agt_readiness', 'SELECT'), has_table_privilege(r, 'public.ediel_agt_readiness', 'INSERT, UPDATE, DELETE'))
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
      UNION ALL SELECT 'guard', p.oid::regprocedure::text, pg_get_functiondef(p.oid) || pg_get_userbyid(p.proowner)
        FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
        WHERE s.nspname || '.' || p.proname = ANY (ARRAY['gridex_unattributed_intake.same_org_number_v1', 'gridex_unattributed_intake.own_party_v1',
          'gridex_unattributed_intake.encoded_wire_view_v1', 'gridex_unattributed_intake.is_wrong_recipient_erasure_v1', 'gridex_ediel_common_header.assert_ack_v1',
          'gridex_ediel_common_header.require_current_scope_v1', 'public.ediel_is_qualified_retention_transition_v1', 'public.gridex_normalize_org_number',
          'gridex_service_permission.history_closed_locally_v1', 'gridex_ediel_retention.contract_copy_preparation_intact_v1',
          'gridex_customer_masterdata.declaration_at_v1', 'gridex_customer_masterdata.replaced_from_v1',
          'gridex_customer_masterdata.stopped_from_v1', 'gridex_customer_masterdata.sent_basis_v1',
          'gridex_customer_masterdata.reject_overlapping_declaration_v1', 'gridex_customer_masterdata.basis_v1',
          'gridex_customer_masterdata.require_current_v1', 'gridex_customer_masterdata.bind_original_v1',
          'gridex_customer_masterdata.prelock_message_v1', 'gridex_switch_cancellations.prelock_customer_source_v1',
          'gridex_switch_cancellations.customer_source_v1'])
      ORDER BY 1, 2`)).rows as Array<{ kind: string; name: string; definition: string }>
    const [before, root] = [await createFullCanonicalDatabase('56e58b95518ec4d5eef210ba16ba46228afb40ac'), await createFullCanonicalDatabase()]
    try {
      for (const db of [before, root]) {
        await db.exec(`ALTER FUNCTION public.ediel_is_qualified_retention_transition_v1(public.ediel_messages, public.ediel_messages) OWNER TO gridex_ediel_retention_owner;
          ALTER FUNCTION gridex_ediel_retention.public_content_v1(public.ediel_messages) OWNER TO gridex_ediel_retention_owner;
          ALTER SCHEMA gridex_ediel_retention OWNER TO gridex_ediel_retention_owner;`)
        if (plan.corrected && db === root) await db.exec('ALTER FUNCTION gridex_ediel_retention.contract_copy_preparation_intact_v1(uuid, uuid) OWNER TO gridex_ediel_retention_owner')
      }
      await before.exec('SET check_function_bodies = on')
      // The export turns row_security off. A session starts with it on, and the retention owner's definition needs that.
      await before.exec('SET row_security = on')
      const guards = ['BEGIN;', ...plan.guards, 'COMMIT;'].join('\n')
      await expect(before.exec(guards)).rejects.toThrow(plan.corrected ? 'ediel_history_permission_local_closures' : 'ediel_agt_readiness')
      await before.exec('ROLLBACK')
      for (const sql of plan.tables) await before.exec(sql)
      await before.exec(guards)
      const checks = (await before.query(`SELECT quote_ident(conname) AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'public.ediel_agt_readiness'::regclass AND contype = 'c'`)).rows as Array<{ name: string; definition: string }>
      for (const { name, definition } of checks) {
        await before.exec(`ALTER TABLE public.ediel_agt_readiness DROP CONSTRAINT ${name}, ADD CONSTRAINT ${name} ${definition}`)
      }
      const [installed, current] = [await shape(before), await shape(root)]
      // Only the write guard of the new-business gate and the trigger that withdraws a sender approval with its test (20270120632001) are
      // left out: nothing in this chain writes the table.
      const gates = ['ediel_agt_readiness_portal_status_guard', 'withdraw_sender_test']
      const omitted = (row: { kind: string; name: string }) => row.kind === 'trigger' && gates.includes(row.name)
      expect(current.filter(omitted).map((row) => row.name).sort()).toEqual(gates)
      expect(installed).toEqual(current.filter((row) => !omitted(row)))
      expect(installed.filter((row) => row.kind === 'guard')).toHaveLength(plan.corrected ? 21 : 8)
    } finally { await before.close(); await root.close() }
  }, 240_000)
  it('installs the disconnection review extracts on the preceding capture with the exact ROOT table, writer and grants', async () => {
    // The workflow's own cutter: the same table of statement bounds and the same slicing.
    const cut = JSON.parse(execFileSync('python3', ['-c', String.raw`
import ast,hashlib,json,pathlib,textwrap
source=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read']()
lines=source.splitlines()
start=next(i for i,line in enumerate(lines) if 'cat > "$DB01_PRIVATE/qualify-current-guards.py"' in line)+1
end=next(i for i in range(start,len(lines)) if lines[i].strip()=='PY')
tree=ast.parse(textwrap.dedent('\n'.join(lines[start:end])))
values={n.targets[0].id:ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign)
  and getattr(n.targets[0],'id','') in {'current_reader_dependencies','dependency_extracts'}}
out=[]
for item in values['current_reader_dependencies']:
  if item['path'] not in values['dependency_extracts'] or 'customer_protected_identities' in item['scope'] or 'supply_reception' in item['path'] or 'customer_contract_events' in item['scope'] or 'registered_supply_basis' in item['path'] or 'new_business_gate' in item['path'] or 'wrong_recipient_erasure' in item['path'] or 'held_permission_answer' in item['path'] or 'close_history_permission' in item['path'] or 'super_admin_approval' in item['path'] or any(name in item['path'] for name in ['energy_sharing_manual_cases', 'energy_sharing_v_requests', 'production_direction_and_consumption_link', 'production_receipt_obligation', 'grant_revocation_legal_time', 'permission_day_boundary_and_erasure', 'production_evidence_sources', 'transport_agent_agreement', 'file_contrl_every_family', 'z03h_bilateral_agreement', 'requeue_wire_references', 'late_supply_ground', 'prodat_renew_unsent_header', 'ediel_prodat_receive_every_subtype', 'imported_contract_pdf_archive', 'utilts_received_sender_history', 'ediel_smode_request_ledger', 'ediel_smode_responses', 'sharing_repeats', 'production_attestation', 'requeue_keeps_origin', 'e66_answers_per_series', 'registry_review_archive', 'registry_file_decision', 'registry_publication', 'registry_approved_source', 'answer_grid_owner']):continue
  text=pathlib.Path(item['path']).read_text();parts=[]
  for a,b in values['dependency_extracts'][item['path']]:
    assert text.count(a)==1
    i=text.index(a);parts.append(text[i:text.index(b,i)])
  sql='BEGIN;\n'+'\n'.join(parts)+'\nCOMMIT;'
  assert hashlib.sha256(sql.encode()).hexdigest()==item['installed_sql_sha256']
  out.append(sql)
print(json.dumps(out))`], { encoding: 'utf8' })) as string[]
    expect(cut).toHaveLength(5)
    const shape = async (db: PGlite) => (await db.query(`
      SELECT 'column' AS kind, a.attname::text AS name, concat_ws(' ', format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attgenerated, pg_get_expr(d.adbin, d.adrelid)) AS definition
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = 'public.customer_disconnection_reviews'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      UNION ALL SELECT 'constraint', conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.customer_disconnection_reviews'::regclass
      UNION ALL SELECT 'index', c.relname, pg_get_indexdef(c.oid) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = 'public.customer_disconnection_reviews'::regclass
      UNION ALL SELECT 'policy', policyname, concat_ws(' ', permissive, roles, cmd, qual, with_check) FROM pg_policies WHERE tablename = 'customer_disconnection_reviews'
      UNION ALL SELECT 'rls', relname, concat_ws(' ', relrowsecurity, relforcerowsecurity) FROM pg_class WHERE oid = 'public.customer_disconnection_reviews'::regclass
      UNION ALL SELECT 'table grant', r, concat_ws(' ', has_table_privilege(r, 'public.customer_disconnection_reviews', 'SELECT'), has_table_privilege(r, 'public.customer_disconnection_reviews', 'INSERT, UPDATE, DELETE, TRUNCATE'))
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
      UNION ALL SELECT 'writer', p.oid::regprocedure::text, pg_get_functiondef(p.oid) FROM pg_proc p WHERE proname = 'gridex_record_customer_disconnection_review_v1'
      UNION ALL SELECT 'writer grant', r, has_function_privilege(r, 'public.gridex_record_customer_disconnection_review_v1(uuid,jsonb,uuid)', 'EXECUTE')::text
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
      ORDER BY 1, 2`)).rows as Array<{ kind: string; name: string; definition: string }>
    const [before, root] = [await createFullCanonicalDatabase('f35faac22d84ae4fad09744bc047f95af2d21fed'), await createFullCanonicalDatabase()]
    try {
      await expect(shape(before)).rejects.toThrow('does not exist')
      for (const sql of cut) await before.exec(sql)
      for (const name of ['20270120280000_customer_disconnection_response_day', '20270120280001_customer_disconnection_silence']) {
        const sql = readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
        expect(readDb01Workflow()).toContain(`{'path': 'supabase/migrations/${name}.sql',\n            'sha256': '${createHash('sha256').update(sql).digest('hex')}'}`)
        await before.exec(sql)
      }
      // schema.sql is a dump: re-adding each check from its own deparsed text gives the same spelling as the dump.
      const checks = (await before.query(`SELECT quote_ident(conname) AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'public.customer_disconnection_reviews'::regclass AND contype = 'c'`)).rows as Array<{ name: string; definition: string }>
      for (const { name, definition } of checks) {
        await before.exec(`ALTER TABLE public.customer_disconnection_reviews DROP CONSTRAINT ${name}, ADD CONSTRAINT ${name} ${definition}`)
      }
      const [installed, current] = [await shape(before), await shape(root)]
      // Only the three policies for signed-in sessions that need the gridex_protected_customers register are left out.
      const omitted = ['customer_disconnection_reviews_permission_guard', 'protected_customer_select_guard', 'protected_customer_update_guard']
      expect(current.filter((row) => row.kind === 'policy' && omitted.includes(row.name))).toHaveLength(3)
      expect(installed).toEqual(current.filter((row) => !(row.kind === 'policy' && omitted.includes(row.name))))
      expect(installed.filter((row) => row.kind === 'column').length).toBeGreaterThan(30)
      expect(installed.filter((row) => row.kind === 'writer')).toHaveLength(1)
    } finally { await before.close(); await root.close() }
  }, 240_000)
  it('executes the unchanged canonical 949 migration once before qualifying its actual catalog transition', () => {
    const result = contrlProbe()
    expect(result.error).toBeNull()
    expect(result.runs).toBe(1)
    expect(result.executions).toEqual([{sqlSha256: '118237935cf39160870272f9a8fc384a435218613309994294793bfe416c2f75', timeout: 120}])
    expect(result.receipt.current_contrl_source_install).toMatchObject({status: 'PASS', exit_code: 0, native_or_approval_credit: false})
    expect(result.queries).toHaveLength(2)
    expect(result.queries.every(query => query.trim().toLowerCase().startsWith('select'))).toBe(true)
  })
  it.each(['fileDrift', 'manifestDrift', 'schemaDrift', 'schemaFileDrift'])('refuses %s before any installation', change => {
    const result = contrlProbe({[change]: true})
    expect(result.error).toBe('db01_current_contrl_source_unqualified')
    expect(result.runs).toBe(0)
  })
  it('retains the reviewed pre-M08 CONTRL capture', () => {
    const capture = execFileSync('git', ['show', '9323cf050cc17b9ca8c1f56dbcf6d863f83d3c14:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52201621635Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the reviewed M08 CONTRL capture', () => {
    const capture = execFileSync('git', ['show', '3c41a61ecfc4ad419a5f4a378694f691bb7b1bdb:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52358759823Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the reviewed actor role CONTRL capture', () => {
    const capture = execFileSync('git', ['show', 'e436e3f945326f42aad7687eea1d0365de6eadd9:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52636457940Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the reviewed permission route CONTRL capture', () => {
    const capture = execFileSync('git', ['show', '699dced02487443afde1e68a1ce422246035cb75:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52643390486Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the XML archive CONTRL capture', () => {
    const capture = execFileSync('git', ['show', 'f2a8b02fe1e81d93e22fcf3c0939b41795c756dc:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52795150073Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the register and CA review CONTRL capture', () => {
    const capture = execFileSync('git', ['show', 'bab8cb3dde2f7bd469d9b5b5ec0a40f58bf93d6a:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52837121660Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the registry commit CONTRL capture', () => {
    const capture = execFileSync('git', ['show', '866a649a819d23eec3d0041da6f802ba04d71ed0:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52844561775Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('retains the recipient registration CONTRL capture', () => {
    const capture = execFileSync('git', ['show', '48bbe48b21c77e36469447982b1d6af92c80b6e7:supabase/schema.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured52938920582Schema)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
  })
  it('accepts the exact candidate schema with the reviewed CONTRL wrapper', () => {
    const capture = readFileSync('supabase/schema.sql', 'utf8')
    const manifest = JSON.parse(readFileSync('scripts/supabase-types-manifest.json', 'utf8')) as {
      active_generated_outputs_origin?: {raw_output_sha256?: Record<string, string>}
    }
    const schemaSha256 = createHash('sha256').update(capture).digest('hex')
    expect(schemaSha256).toBe(captured53311393784Schema)
    expect(schemaSha256).toBe(manifest.active_generated_outputs_origin?.raw_output_sha256?.['schema.sql'])
    expect(schemaSha256).not.toBe(db01ContrlSchemaSha256)
    expect(contrlProbe({}, capture, schemaSha256)).toMatchObject({
      error: null, runs: 1,
      receipt: { current_contrl_source_install: { status: 'PASS', source_schema_sha256: schemaSha256 } },
    })
    const unknownCapture = capture + '\n-- unreviewed capture'
    const unknownHash = createHash('sha256').update(unknownCapture).digest('hex')
    expect(contrlProbe({}, unknownCapture, unknownHash)).toMatchObject({
      error: 'db01_current_contrl_source_unqualified', runs: 0, queries: [],
    })
  })
  it.each(['preimageDrift', 'metadataShape', 'missingCatalog'])('refuses catalog %s before any installation', change => {
    const result = contrlProbe({[change]: true})
    expect(result.error).toBe('db01_current_contrl_preimage_unqualified')
    expect(result.runs).toBe(0)
  })
  it.each(['postimageDrift', 'metadataDrift', 'oidDrift'])('cannot qualify %s after execution', change => {
    const result = contrlProbe({[change]: true})
    expect(result.error).toBe('db01_current_contrl_catalog_changed')
    expect(result.runs).toBe(1)
    expect(result.receipt.current_contrl_source_install?.status).not.toBe('PASS')
  })
  it.each([['ddlFailure', 'db01_current_contrl_install_failed'], ['unknownOutcome', 'db01_current_contrl_install_outcome_unknown']])('does not retry or qualify %s', (change, error) => {
    const result = contrlProbe({[change]: true})
    expect(result.error).toBe(error)
    expect(result.runs).toBe(1)
    expect(result.receipt.current_contrl_source_install?.status).not.toBe('PASS')
  })
})

const contrlQualificationHarness = String.raw`
import ast, copy, json, pathlib, re, sys, textwrap
case=sys.argv[1];source=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read']()
programs=[ast.parse(textwrap.dedent(x)) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",source,re.S)]
module=next(tree for tree in programs if any(isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='expected_historical' for t in n.targets) for n in tree.body))
definitions=[n for n in module.body if isinstance(n,ast.FunctionDef) and n.name=='qualify_current_contrl_execution']
calls=[n for n in module.body if isinstance(n,ast.Expr) and isinstance(n.value,ast.Call) and isinstance(n.value.func,ast.Name) and n.value.func.id=='qualify_current_contrl_execution']
if len(definitions)!=1 or len(calls)!=1:
 print(json.dumps({'error':'db01_current_contrl_qualifier_missing'}));sys.exit(0)
donor={'path':'supabase/migrations/20261030130400_ediel_contrl_retained_source_linear.sql','mode':'100644','git_blob_oid':'5855a585e4fedfbd13122471e77baff118224a7d','sha256':'118237935cf39160870272f9a8fc384a435218613309994294793bfe416c2f75'}
pre='142f25b2cfdb260e7183a2ceb5fcb309498bd0bc9b86ce297738743f9434707e';post='e1ce86e1838a96ecb8b17b70c32c1b21e662ca37d173627a9722f6b76ca00ffa';schema=sys.argv[2]
before={'oid':'12345','metadata_sha256':'a'*64,'body_sha256':pre};after={**before,'body_sha256':post}
record={'schema':'db01_current_contrl_source_v1','status':'PASS','exit_code':0,'native_or_approval_credit':False,'source_sha':'synthetic-head','source_schema_sha256':schema,'donor':donor,'preimage_sha256':pre,'postimage_sha256':post,'expected_definition_sha256':'3a30784f46f6f86905f19f5e8e0a8719b1485bdba39f1cecd331df7c66cd5be6' if schema in ('2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106','183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6','4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22','4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0','4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a','e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824','bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716','8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734','a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88','ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56','da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db','2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0','cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6','7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca','a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8','c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663','fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6','53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e','539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f','b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4','6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd') else '72f56c36a939142fd80ea0630a90c002fcec206437238010634530e46f34927d','catalog_before':before,'catalog_after':after}
receipt={'checkout_sha':'synthetic-head','root_source':{'blobs':{donor['path']:{k:v for k,v in donor.items() if k!='path'},'supabase/schema.sql':{'sha256':schema}}},'current_contrl_source_install':record}
if case=='missing':del receipt['current_contrl_source_install']
if case=='failed':record['status']='EXECUTED_UNQUALIFIED'
if case=='wrong-exit':record['exit_code']=17
if case=='wrong-head':record['source_sha']='different-head'
if case=='wrong-schema':record['source_schema_sha256']='0'*64
if case=='unreviewed-schema':
 record['source_schema_sha256']='0'*64
 receipt['root_source']['blobs']['supabase/schema.sql']['sha256']='0'*64
if case=='mismatched-reviewed-schema':record['source_schema_sha256']=sys.argv[3]
if case=='previous-schema':
 record['source_schema_sha256']=sys.argv[3]
 receipt['root_source']['blobs']['supabase/schema.sql']['sha256']=sys.argv[3]
if case=='wrong-donor':record['donor']={**donor,'sha256':'0'*64}
if case=='wrong-preimage':record['catalog_before']={**before,'body_sha256':'0'*64}
if case=='wrong-postimage':record['catalog_after']={**after,'body_sha256':'0'*64}
if case=='wrong-metadata':record['catalog_after']={**after,'metadata_sha256':'b'*64}
if case=='wrong-oid':record['catalog_after']={**after,'oid':'54321'}
if case=='fake-credit':record['native_or_approval_credit']=True
namespace={'receipt':receipt,'re':re}
error=None
try:exec(compile(ast.Module(body=definitions+calls,type_ignores=[]),'<actual-final-contrl-qualification>','exec'),namespace)
except Exception as e:error=str(e)
print(json.dumps({'error':error}))
`
it.each(['valid', 'missing', 'failed', 'wrong-exit', 'wrong-head', 'wrong-schema', 'unreviewed-schema', 'mismatched-reviewed-schema', 'previous-schema', 'wrong-donor', 'wrong-preimage', 'wrong-postimage', 'wrong-metadata', 'wrong-oid', 'fake-credit'])(
  'requires an exact executed CONTRL receipt in final workflow qualification: %s', change => {
    const candidateHash = createHash('sha256').update(readFileSync('supabase/schema.sql')).digest('hex')
    const priorSchemas = change === 'previous-schema' ? [post949Schema, currentSchema]
      : change === 'mismatched-reviewed-schema' ? [previousWriterSchema, billnegSchema, capturedInvoiceSchema] : [previousWriterSchema]
    const schemaHashes = change === 'valid'
      ? [db01ContrlSchemaSha256, previousWriterSchema, billnegSchema, capturedInvoiceSchema, candidateHash] : [candidateHash]
    for (const schemaHash of schemaHashes) {
      for (const previous of priorSchemas) {
        const result = JSON.parse(execFileSync('python3', ['-c', contrlQualificationHarness, change, schemaHash, previous], {
          encoding: 'utf8', timeout: 5000,
        }))
        expect(result.error).toBe(change === 'valid' ? null : 'db01_current_contrl_execution_required')
      }
    }
  })

// This case parses complete current and historical schema captures. Keep Vitest's deadline
// outside the bounded Python subprocess so it can report the underlying error.
it('preserves historical writer closures and pins the current qualified successor', { timeout: 165_000 }, () => {
  const python = String.raw`
import ast, hashlib, json, pathlib, re, subprocess, sys, tempfile, textwrap
repo=pathlib.Path.cwd();lines=__import__('runpy').run_path('scripts/ediel-db01/workflow_source.py')['read'](repo).splitlines()
start=next(i for i,line in enumerate(lines) if 'cat > "$DB01_PRIVATE/qualify-current-guards.py"' in line)+1
end=next(i for i in range(start,len(lines)) if lines[i].strip()=='PY')
tree=ast.parse(textwrap.dedent('\n'.join(lines[start:end])))
names={'blocks','functions','observe_current_write_api','current_write_api_schema_profile','current_write_api_install_spec'}
nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in names]
sha=lambda value:hashlib.sha256(value.encode()).hexdigest()
def fail(message):raise RuntimeError(message)
namespace={'json':json,'re':re,'hashlib':hashlib,'sha':sha,'fail':fail}
exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-writer-source-closure>','exec'),namespace)
spec=namespace['current_write_api_install_spec']();results=[]
historical,current=json.load(sys.stdin)
def captures():
 # Stream each full Git capture. Preserve the two original fixture positions
 # and compare the working schema last, without retaining every raw dump.
 for revision in (
  '14007c0938af0e0d7de136fe76748b3589822ca6',
  '9f20356c2deefeb1f264d5746798dd09ec85b663',
  'historical',
  'current',
  '280dcfc58df476b0a6525cbcfb40abd98760a6f3',
  'f50e47f24ed5a89befb76cffb6634ff0d7e08f3a',
  '857f8b5c2faf9b99141b5d1bb24ecfe5e47887d4',
  'f1101978dce7e3ebdd41ccdd66e2e71bbdc9fdf3',
  'a8a7f8821de4d6af53e66f37f6513c99a844793a',
  '3aade06a6c589d6cf9f70d782c06036f72fbc230',
  '36744215a452a970aa6a464bec9ec6ee77765f90',
  'd5849a3581087ca24b87caca0aedf516bef3df45',
  '7f48e6b900e6a4858702f3a71453196478c4ff54',
  '0e973f5df25a5fd3f74d012a5f5c560a5945821e',
  '78871019f8a0386a83cba0b09be3ce2be66effb7',
  '928fc621ff4f685b1235d881a25faf5f3541dd00',
  '0949a053b1a0204ec908753abe9d92a913093356',
  'a3799de08c23295741db7ad3f768a9d057cbaa56',
  '231b212d4c0899e15883733fbc3a95717c220cea',
  '7e1421591613c7a00d420e350fbb5b98dfc26d6e',
  'f229ff609640f80f8fe90067c2b404e84b8f0758',
  'b415301e7',
  'b2cf87a6c',
  '95850c878',
  '95e7c66e7',
  '0360774489',
  '4595c8626',
  '8f8e62888',
  'e7d9a844d',
  '759fa0932',
  '73837c73e',
  '0e3d14ee5',
  '20285dda3',
  'd80a441ac',
  '2824d7af9',
  'b74fbd9e2',
  '167237174',
  '935e1d64f',
  'bf2ad0b88',
  '9be3a1f27',
  'e196d4e4b',
  'd8739bd60',
  'b36f40dec',
  'ba471922f',
  '547b0abaf',
  'caaa9dcb6633e15c6ffaf579518a60e3210cf613',
  '6d1bf8f81fb2f7ae441a843341ec8661a02f7eef',
  '6fdd1e5fb884ff9cc24d84323288892b3e90d481',
  'cd2a1d4953dc33c3d407d053ab51611f2bb91c98',
  '027852d54a8e4c2f721e84c3e1908a4c59a84d07',
  'b71633ba503c591c941a4b7e235a227fb93b200f',
  'd8982d645d7f9fdc44eff0b512f10b8ba2731220',
  'e2595f39505eae1a6109260a50e1cf3076e4ee94',
  '42e304f972b90e14002d5ec3a9750ecdcf848a28',
  'fba907b95860eec1936b79fcf283b57fa5fabf2e',
  '8f6518a2fd0469ef37e3712cdaf08e650503ce13',
  '4042e5eb33b8b4d5869527a4b6c9a38454bb86d8',
  '69a65bac56dac7ab799fd381bc4a86a5ab93f527',
  '7285b38cd1a8c61d8808f770638f859b2a263152',
  '67216d9fa1c2a20b9ebf32ce3e8a5f7654b64b1d',
  'd1045f03725845a1e5dccf100c72d0059b9882db',
  'eecc320158bf02d3164a461eced88722db633e97',
  'f0e543c523c805a850867df123106d706160f4f5',
  'c29cf5a2edc558dd7c296bc559dba5e7f6f1fdf9',
  '9241307cbb755513d6255b525c1c9bfd66cc144a',
  '69c91897389068f78adcdc421bdd5c73b61d44eb',
  '64de7e678eb3bf616ec76d95843a59706ae17d7e',
  'f35faac22d84ae4fad09744bc047f95af2d21fed',
  'e43bc03e30edbfcb82d32c2371b4e44ce4dcc8f0',
  'ea721781a5edd0efded1d48f649eae2d05124f92',
  '8f26edb0897efec48dd49349a47ea40e561a71e7',
  '323f9c11a9d3042263b3a596db3606bd5c31d728',
  '15e1ac45c9c7970643eb6c6bd191446e42702ed8',
  '5e1589d087d1c9b7272aff842d26d8d0adfc18a7',
  'a6b9b532f90d2d94675e44a632836313d2f65ffc',
  '6ebb98524fea5401dc13762f4b4fe95f25c35636',
  'bf081848c841b1a5590c99a1f14ebb4c49fd70d2',
  '9668630db495fd5a4d2167ce088f50fc4fb84fd9',
  '43921d1a62908cde4599b347a2bc160d576fbe9f',
  'b119d644c23db79ceab0155402c766cb594c5da6',
  'def9e2b034f48bd2e7f4080df2fa729e27ee5f34',
  '795466e8df77b219ad57380c45e5d1d1e9186f98',
  '1111a6b39027afdbb3a437273182f6a3c5272e51',
  '2b855cb63a6cb7a9f8827efe369235eec9434ad4',
  'cc4ca34bef1679606aaa581ab24a6e8c91f35a8a',
  '622c87bec9c242dc7394845c72016455ac6239ed',
  '917d34dbaf6c08b9cfd26cfafb16710e3e906c90',
  'd7624c55dfadc3091e483c408d6a751f013a38f6',
  'd2665dac097225d153c0c89355a48b6121ff015b',
  '9323cf050cc17b9ca8c1f56dbcf6d863f83d3c14',
  '3c41a61ecfc4ad419a5f4a378694f691bb7b1bdb',
  'e436e3f945326f42aad7687eea1d0365de6eadd9',
  '699dced02487443afde1e68a1ce422246035cb75',
  'f2a8b02fe1e81d93e22fcf3c0939b41795c756dc',
  'bab8cb3dde2f7bd469d9b5b5ec0a40f58bf93d6a',
  '866a649a819d23eec3d0041da6f802ba04d71ed0',
  '48bbe48b21c77e36469447982b1d6af92c80b6e7',
  'dbd75bcc93d86151f03a0cd11f4d8f1e603d46e6',
  '49632e12360416e1f9b149ce4757bdc24fd4dac5',
  '1b9107d28559c892bd962a2c692247f01224b57c',
  'e0e3bf4bf97653b0570c556abf99a8289ee9bb15',
  '3b1922161d16d71a15c25e7d64ea48a022513c4e',
  '0bdb8e37508884dab2b5141b75ed75e869d395d6',
  '5ba651068068f8752b4375e94b5de5daf079d9d9',
  '5061eba74703af901a5955a90c4915afe9353ce3',
  'e84e3e11fbeb976b1cec1ba450d29ee852b97e5e',
  'fdc0a9ebcd4d50f51778e4534434228219197277',
 ):
  if revision=='historical':yield historical
  elif revision=='current':yield current
  else:yield subprocess.check_output(['git','show',revision+':supabase/schema.sql']).decode()
 yield (repo/'supabase/schema.sql').read_bytes().decode()
with tempfile.TemporaryDirectory(prefix='db01-writer-source-closure-') as folder:
 path=pathlib.Path(folder)/'receipt.json'
 for source in captures():
  catalog=namespace['blocks'](source);receipt={'checkout_sha':'source-only','root_source':{'blobs':{'supabase/schema.sql':{'sha256':sha(source)}}}}
  namespace.update(expected=catalog,source_functions=namespace['functions'](catalog),receipt=receipt,receipt_path=path,sql=lambda query:'[]')
  namespace['observe_current_write_api']();observation=receipt['current_write_api_observation']
  names=set(observation['planned_function_names'])
  acl={key:body for key,body in catalog.items() if key[1]=='ACL' and key[2].startswith('FUNCTION ')
      and key[0]+'.'+key[2][len('FUNCTION '):].split('(')[0] in names}
  # Share only byte-identical SQL strings across adjacent catalogs. Keep
  # all object keys, changed definitions and authorization checks intact.
  if results:
   prior=results[-1]['catalog']
   for key,body in catalog.items():
    if prior.get(key)==body:catalog[key]=prior[key]
  results.append({'schema':sha(source),'definitions':observation['canonical_function_definitions'],'names':names,'acl':acl,'catalog':catalog})
 old_result, post949_result, frozen_result, current_result, previous_result, billneg_result, invoice_result, customer_sync_result, classification_read_result, findings_result, matched_e66_result, mixed_e66_result, session_ack_result, ac0048c2_result, role_profile, followup, rc, p9, p11, p12, p13, p14, portal, fiscal, sysactor, wipe, term, batch, credit, b1319, s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12, s13, s14, s15, s16, s17, s18, s19, s20, s21, s22, s23, s24, s25, s26, s27, s28, s29, s30, s31, s32, s33, s34, s35, s36, s37, s38, s39, s40, s41, s42, s43, s44, s45, s46, s47, s48, s49, s50, s51, s52, s53, s54, s55, s56, s57, s58, s59, s60, s61, s62, s63, s64, s65, s66, s67, s68, s69, s70, s71, s72, s73, s74, s75, s76, s77, s78=results
 successor=ac0048c2_result
 del results[-100:]
 def revoke_api_truncate(body):
  # 20261214100000: anon/authenticated keep every table privilege except TRUNCATE; other grantees are untouched.
  full='SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE'
  def line(m):
   privileges=full if m[1]=='ALL' else ','.join(x for x in m[1].split(',') if x!='TRUNCATE')
   return 'GRANT '+privileges+' ON TABLE '+m[2]+' TO '+m[3]+';'
  return re.sub(r'^GRANT (\S+) ON TABLE (\S+) TO (anon|authenticated);$',line,body,flags=re.M)
 def changed_objects(before,after):
  return [list(key) for key in sorted(set(before['catalog'])|set(after['catalog']))
          if before['catalog'].get(key)!=after['catalog'].get(key)]
 billneg_changed=changed_objects(previous_result,billneg_result)
 billneg_added=[list(key) for key in sorted(set(billneg_result['catalog'])-set(previous_result['catalog']))]
 invoice_changed=changed_objects(billneg_result,invoice_result)
 customer_sync_changed=changed_objects(invoice_result,customer_sync_result)
 archive_read_changed=changed_objects(customer_sync_result,classification_read_result)
 findings_changed=changed_objects(classification_read_result,findings_result)
 contrl=('gridex_ack_authority','FUNCTION','read_outbound_originals_v1(uuid, text)')
 contrl_acl=('gridex_ack_authority','ACL','FUNCTION read_outbound_originals_v1(p_source uuid, p_family text)')
 changed=[list(key) for key in sorted(set(old_result['catalog'])|set(post949_result['catalog']))
          if old_result['catalog'].get(key)!=post949_result['catalog'].get(key)]
 changed_definitions=[key[0]+'.'+key[2].split('(')[0] for key in sorted(set(frozen_result['catalog'])&set(current_result['catalog']))
    if key[1]=='FUNCTION' and key[0]+'.'+key[2].split('(')[0] in frozen_result['names']
    and frozen_result['catalog'][key]!=current_result['catalog'][key]]
 added_acls=[list(key) for key in sorted(set(current_result['acl'])-set(frozen_result['acl']))]
 inherited_acls_unchanged=all(current_result['acl'].get(key)==value for key,value in frozen_result['acl'].items())
 p11_tables=['customer_import_batches','customer_import_rows','production_route_wizard_runs','tenant_governance_events','ediel_test_customers','ediel_test_expected_acks','ediel_test_expected_values','ediel_test_facilities','ediel_test_field_values','ediel_test_metering_points']
 print(json.dumps({'schemaPins':spec['reviewed_schema_hashes'],'oldSchema':old_result['schema'],'post949Schema':post949_result['schema'],
   'historicalSchema':frozen_result['schema'],'currentSchema':current_result['schema'],'previousWriterSchema':previous_result['schema'],
   'billnegSchema':billneg_result['schema'],'invoiceSchema':invoice_result['schema'],'successorSchema':successor['schema'],
   'successorAddedNames':sorted(successor['names']-current_result['names']),
   'billnegChanged':billneg_changed,'billnegOnlyAddsObjects':billneg_changed==billneg_added,
   'billnegWriterDefinitionsUnchanged':billneg_result['definitions']==previous_result['definitions'],
   'billnegWriterAclsUnchanged':billneg_result['acl']==previous_result['acl'],
   'invoiceChanged':invoice_changed,
   'invoiceWriterDefinitionsUnchanged':invoice_result['definitions']==billneg_result['definitions'],
   'invoiceWriterAclsUnchanged':invoice_result['acl']==billneg_result['acl'],
   'customerSyncChanged':customer_sync_changed,
   'customerSyncWriterDefinitionsUnchanged':customer_sync_result['definitions']==invoice_result['definitions'],
   'customerSyncWriterAclsUnchanged':customer_sync_result['acl']==invoice_result['acl'],
   'archiveReadChanged':archive_read_changed,
   'archiveReadWriterDefinitionsUnchanged':classification_read_result['definitions']==customer_sync_result['definitions'],
   'archiveReadWriterAclsUnchanged':classification_read_result['acl']==customer_sync_result['acl'],
   'classificationReadSchema':classification_read_result['schema'],
   'findingsObjectCount':len(findings_changed),
   'findingsObjectListSha256':sha(json.dumps(findings_changed,separators=(',',':'))),
   'findingsWriterDefinitionsUnchanged':findings_result['definitions']==classification_read_result['definitions'],
   'findingsWriterAclsUnchanged':findings_result['acl']==classification_read_result['acl'],
   'findingsContrlUnchanged':all(findings_result['catalog'][key]==classification_read_result['catalog'][key] for key in (contrl,contrl_acl)),
   'matchedE66Changed':changed_objects(findings_result,matched_e66_result),
   'matchedE66WriterUnchanged':matched_e66_result['definitions']==findings_result['definitions'] and matched_e66_result['acl']==findings_result['acl'],
   'mixedE66RepliesChanged':changed_objects(matched_e66_result,mixed_e66_result),
   'mixedE66RepliesWriterUnchanged':mixed_e66_result['definitions']==matched_e66_result['definitions'] and mixed_e66_result['acl']==matched_e66_result['acl'],
   'mixedE66RepliesContrlUnchanged':all(mixed_e66_result['catalog'][key]==matched_e66_result['catalog'][key] for key in (contrl,contrl_acl)),
   'sessionAckChanged':changed_objects(mixed_e66_result,session_ack_result),
   'sessionAckWriterUnchanged':session_ack_result['definitions']==mixed_e66_result['definitions'] and session_ack_result['acl']==mixed_e66_result['acl'],
   'sessionAckContrlUnchanged':all(session_ack_result['catalog'][key]==mixed_e66_result['catalog'][key] for key in (contrl,contrl_acl)),
   'ac0048c2Changed':changed_objects(session_ack_result,successor),
   'ac0048c2WriterUnchanged':successor['definitions']==session_ack_result['definitions'] and successor['acl']==session_ack_result['acl'],
   'ac0048c2WriterChanges':{'names':sorted(successor['names']^session_ack_result['names']),
    'definitions':sorted(x['identity'] for x in successor['definitions'] if x not in session_ack_result['definitions'])+sorted(x['identity'] for x in session_ack_result['definitions'] if x not in successor['definitions']),
    'acl':sorted(list(k) for k in set(successor['acl'])|set(session_ack_result['acl']) if successor['acl'].get(k)!=session_ack_result['acl'].get(k))},
   'ac0048c2ContrlUnchanged':all(successor['catalog'][key]==session_ack_result['catalog'][key] for key in (contrl,contrl_acl)),
   'successorRemovedNames':sorted(current_result['names']-successor['names']),
   'changedObjects':changed,'writerCounts':[len(x['names']) for x in results],
   'writerDefinitionDigests':[sha(json.dumps(x['definitions'],sort_keys=True,separators=(',',':'))) for x in results],
   'historicalDefinitionsIdentical':all(x['definitions']==old_result['definitions'] for x in results[:3]),
   'writerAclCounts':[len(x['acl']) for x in results],
   'historicalAclsIdentical':all(x['acl']==old_result['acl'] for x in results[:3]),
   'currentAddedNames':sorted(current_result['names']-frozen_result['names']),
   'currentRemovedNames':sorted(frozen_result['names']-current_result['names']),
   'currentChangedDefinitions':changed_definitions,'currentAddedAcls':added_acls,
   'currentInheritedAclsUnchanged':inherited_acls_unchanged,
   'writerProfiles':[{'schema':x['schema'],'count':len(x['names'])==namespace['current_write_api_schema_profile'](x['schema'])['function_count'],
     'canonical':sha(json.dumps(x['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](x['schema'])['canonical_definitions_sha256'],
     'installSpec':{k:namespace['current_write_api_install_spec'](x['schema'])[k] for k in ('function_count','canonical_definitions_sha256','before_catalog_sha256')}}
     for x in (session_ack_result,successor)],
   'roleProfileSchema':role_profile['schema'],'roleProfileChanged':changed_objects(successor,role_profile),
   'roleProfileWriterUnchanged':role_profile['definitions']==successor['definitions'] and role_profile['acl']==successor['acl'] and role_profile['names']==successor['names'],
   'roleProfileWriterProfile':namespace['current_write_api_schema_profile'](role_profile['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'followupSchema':followup['schema'],
   'followupChangedCount':len(changed_objects(role_profile,followup)),
   'followupChangedListSha256':sha(json.dumps(changed_objects(role_profile,followup),separators=(',',':'))),
   'followupWriterNamesUnchanged':followup['names']==role_profile['names'],
   'followupWriterDefinitionsUnchanged':followup['definitions']==role_profile['definitions'],
   'followupWriterAclChanges':{json.dumps(list(k)):[[l for l in (role_profile['acl'].get(k) or '').splitlines() if l not in (followup['acl'].get(k) or '').splitlines()],
     [l for l in (followup['acl'].get(k) or '').splitlines() if l not in (role_profile['acl'].get(k) or '').splitlines()]]
     for k in sorted(set(role_profile['acl'])|set(followup['acl'])) if role_profile['acl'].get(k)!=followup['acl'].get(k)},
   'followupContrlUnchanged':all(followup['catalog'][key]==role_profile['catalog'][key] for key in (contrl,contrl_acl)),
   'followupWriterProfile':namespace['current_write_api_schema_profile'](followup['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'rcSchema':rc['schema'],'rcChanged':changed_objects(followup,rc),
   'rcWriterUnchanged':rc['names']==followup['names'] and rc['definitions']==followup['definitions'] and rc['acl']==followup['acl'],
   'rcContrlUnchanged':all(rc['catalog'][key]==followup['catalog'][key] for key in (contrl,contrl_acl)),
   'rcWriterProfile':namespace['current_write_api_schema_profile'](rc['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'p9Schema':p9['schema'],'p9Changed':changed_objects(rc,p9),
   'p9AclNarrowingOnly':all(set(l for l in rc['catalog'][k].splitlines()) and all(
     any(n.split(' ON ')[1:]==o.split(' ON ')[1:] and set(n.split(' ON ')[0][len('GRANT '):].split(','))<=(
       {'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'} if o.split(' ON ')[0]=='GRANT ALL' else set(o.split(' ON ')[0][len('GRANT '):].split(',')))
       for o in rc['catalog'][k].splitlines() if o.startswith('GRANT '))
     for n in p9['catalog'][k].splitlines() if n.startswith('GRANT ')) for k in map(tuple,changed_objects(rc,p9))),
   'p9WriterUnchanged':p9['names']==rc['names'] and p9['definitions']==rc['definitions'] and p9['acl']==rc['acl'],
   'p9ContrlUnchanged':all(p9['catalog'][key]==rc['catalog'][key] for key in (contrl,contrl_acl)),
   'p9WriterProfile':namespace['current_write_api_schema_profile'](p9['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'p11Schema':p11['schema'],'p11ChangedCount':len(changed_objects(p9,p11)),
   'p11ChangedListSha256':sha(json.dumps(changed_objects(p9,p11),separators=(',',':'))),
   'p11OnlyAdditions':all(tuple(key) not in p9['catalog'] for key in changed_objects(p9,p11)),
   'p11ChangedKinds':sorted({key[1] for key in changed_objects(p9,p11)}),
   'p11EveryObjectOnNewLegacyTable':all(key[0]=='public' and any(table in key[2] for table in p11_tables) for key in changed_objects(p9,p11)),
   'p11WriterUnchanged':p11['names']==p9['names'] and p11['definitions']==p9['definitions'] and p11['acl']==p9['acl'],
   'p11ContrlUnchanged':all(p11['catalog'][key]==p9['catalog'][key] for key in (contrl,contrl_acl)),
   'p11WriterProfile':namespace['current_write_api_schema_profile'](p11['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'p12Schema':p12['schema'],'p12ChangedCount':len(changed_objects(p11,p12)),
   'p12ChangedListSha256':sha(json.dumps(changed_objects(p11,p12),separators=(',',':'))),
   'p12ModifiedExisting':[key for key in changed_objects(p11,p12) if tuple(key) in p11['catalog']],
   'p12ChangedKinds':sorted({key[1] for key in changed_objects(p11,p12)}),
   'p12WriterUnchanged':p12['names']==p11['names'] and p12['definitions']==p11['definitions'] and p12['acl']==p11['acl'],
   'p12ContrlUnchanged':all(p12['catalog'][key]==p11['catalog'][key] for key in (contrl,contrl_acl)),
   'p12WriterProfile':namespace['current_write_api_schema_profile'](p12['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'p13Schema':p13['schema'],'p13Changed':changed_objects(p12,p13),
   'p13WriterUnchanged':p13['names']==p12['names'] and p13['definitions']==p12['definitions'] and p13['acl']==p12['acl'],
   'p13ContrlUnchanged':all(p13['catalog'][key]==p12['catalog'][key] for key in (contrl,contrl_acl)),
   'p13WriterProfile':namespace['current_write_api_schema_profile'](p13['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'p14Schema':p14['schema'],'p14ChangedCount':len(changed_objects(p13,p14)),
   'p14ChangedListSha256':sha(json.dumps(changed_objects(p13,p14),separators=(',',':'))),
   'p14ModifiedExisting':[key for key in changed_objects(p13,p14) if tuple(key) in p13['catalog']],
   'p14ChangedKinds':sorted({key[1] for key in changed_objects(p13,p14)}),
   'p14WriterUnchanged':p14['names']==p13['names'] and p14['definitions']==p13['definitions'] and p14['acl']==p13['acl'],
   'p14ContrlUnchanged':all(p14['catalog'][key]==p13['catalog'][key] for key in (contrl,contrl_acl)),
   'p14WriterProfile':namespace['current_write_api_schema_profile'](p14['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'portalWriterProfile':namespace['current_write_api_schema_profile'](portal['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'portalSchema':portal['schema'],'portalChangedCount':len(changed_objects(p14,portal)),
   'portalChangedListSha256':sha(json.dumps(changed_objects(p14,portal),separators=(',',':'))),
   'portalModifiedExisting':[key for key in changed_objects(p14,portal) if tuple(key) in p14['catalog']],
   'portalChangedKinds':sorted({key[1] for key in changed_objects(p14,portal)}),
   'portalWriterUnchanged':portal['names']==p14['names'] and portal['definitions']==p14['definitions'] and portal['acl']==p14['acl'],
   'portalContrlUnchanged':all(portal['catalog'][key]==p14['catalog'][key] for key in (contrl,contrl_acl)),
   'fiscalSchema':fiscal['schema'],'fiscalChanged':changed_objects(portal,fiscal),
   'fiscalWriterUnchanged':fiscal['names']==portal['names'] and fiscal['definitions']==portal['definitions'] and fiscal['acl']==portal['acl'],
   'fiscalContrlUnchanged':all(fiscal['catalog'][key]==portal['catalog'][key] for key in (contrl,contrl_acl)),
   'fiscalWriterProfile':namespace['current_write_api_schema_profile'](fiscal['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'sysactorWriterProfile':namespace['current_write_api_schema_profile'](sysactor['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'sysactorSchema':sysactor['schema'],'sysactorChangedCount':len(changed_objects(fiscal,sysactor)),
   'sysactorChangedListSha256':sha(json.dumps(changed_objects(fiscal,sysactor),separators=(',',':'))),
   'sysactorModifiedExisting':[key for key in changed_objects(fiscal,sysactor) if tuple(key) in fiscal['catalog']],
   'sysactorChangedKinds':sorted({key[1] for key in changed_objects(fiscal,sysactor)}),
   'sysactorWriterUnchanged':sysactor['names']==fiscal['names'] and sysactor['definitions']==fiscal['definitions'] and sysactor['acl']==fiscal['acl'],
   'sysactorContrlUnchanged':all(sysactor['catalog'][key]==fiscal['catalog'][key] for key in (contrl,contrl_acl)),
   'wipeWriterProfile':namespace['current_write_api_schema_profile'](wipe['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'wipeSchema':wipe['schema'],'wipeChangedCount':len(changed_objects(sysactor,wipe)),
   'wipeChangedListSha256':sha(json.dumps(changed_objects(sysactor,wipe),separators=(',',':'))),
   'wipeModifiedExisting':[key for key in changed_objects(sysactor,wipe) if tuple(key) in sysactor['catalog']],
   'wipeChangedKinds':sorted({key[1] for key in changed_objects(sysactor,wipe)}),
   'wipeWriterUnchanged':wipe['names']==sysactor['names'] and wipe['definitions']==sysactor['definitions'] and wipe['acl']==sysactor['acl'],
   'wipeContrlUnchanged':all(wipe['catalog'][key]==sysactor['catalog'][key] for key in (contrl,contrl_acl)),
   'termWriterProfile':namespace['current_write_api_schema_profile'](term['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'termSchema':term['schema'],'termChangedCount':len(changed_objects(wipe,term)),
   'termChangedListSha256':sha(json.dumps(changed_objects(wipe,term),separators=(',',':'))),
   'termModifiedExisting':[key for key in changed_objects(wipe,term) if tuple(key) in wipe['catalog']],
   'termChangedKinds':sorted({key[1] for key in changed_objects(wipe,term)}),
   'termWriterUnchanged':term['names']==wipe['names'] and term['definitions']==wipe['definitions'] and term['acl']==wipe['acl'],
   'termContrlUnchanged':all(term['catalog'][key]==wipe['catalog'][key] for key in (contrl,contrl_acl)),
   'batchWriterProfile':namespace['current_write_api_schema_profile'](batch['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'batchSchema':batch['schema'],'batchChangedCount':len(changed_objects(term,batch)),
   'batchChangedListSha256':sha(json.dumps(changed_objects(term,batch),separators=(',',':'))),
   'batchModifiedExisting':[key for key in changed_objects(term,batch) if tuple(key) in term['catalog']],
   'batchChangedKinds':sorted({key[1] for key in changed_objects(term,batch)}),
   'batchWriterUnchanged':batch['names']==term['names'] and batch['definitions']==term['definitions'] and batch['acl']==term['acl'],
   'batchContrlUnchanged':all(batch['catalog'][key]==term['catalog'][key] for key in (contrl,contrl_acl)),
   'creditWriterProfile':namespace['current_write_api_schema_profile'](credit['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'creditSchema':credit['schema'],'creditChangedCount':len(changed_objects(batch,credit)),
   'creditChangedListSha256':sha(json.dumps(changed_objects(batch,credit),separators=(',',':'))),
   'creditModifiedExisting':[key for key in changed_objects(batch,credit) if tuple(key) in batch['catalog']],
   'creditChangedKinds':sorted({key[1] for key in changed_objects(batch,credit)}),
   'creditWriterUnchanged':credit['names']==batch['names'] and credit['definitions']==batch['definitions'] and credit['acl']==batch['acl'],
   'creditContrlUnchanged':all(credit['catalog'][key]==batch['catalog'][key] for key in (contrl,contrl_acl)),
   'b1319WriterProfile':namespace['current_write_api_schema_profile'](b1319['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   'b1319Schema':b1319['schema'],'b1319ChangedCount':len(changed_objects(credit,b1319)),
   'b1319ChangedListSha256':sha(json.dumps(changed_objects(credit,b1319),separators=(',',':'))),
   'b1319ModifiedExisting':[key for key in changed_objects(credit,b1319) if tuple(key) in credit['catalog']],
   'b1319ChangedKinds':sorted({key[1] for key in changed_objects(credit,b1319)}),
   'b1319WriterUnchanged':b1319['names']==credit['names'] and b1319['definitions']==credit['definitions'] and b1319['acl']==credit['acl'],
   'b1319ContrlUnchanged':all(b1319['catalog'][key]==credit['catalog'][key] for key in (contrl,contrl_acl)),
   's1WriterProfile':namespace['current_write_api_schema_profile'](s1['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's1Schema':s1['schema'],'s1ChangedCount':len(changed_objects(b1319,s1)),
   's1ChangedListSha256':sha(json.dumps(changed_objects(b1319,s1),separators=(',',':'))),
   's1ModifiedExisting':[key for key in changed_objects(b1319,s1) if tuple(key) in b1319['catalog']],
   's1ChangedKinds':sorted({key[1] for key in changed_objects(b1319,s1)}),
   's1WriterUnchanged':s1['names']==b1319['names'] and s1['definitions']==b1319['definitions'] and s1['acl']==b1319['acl'],
   's1ContrlUnchanged':all(s1['catalog'][key]==b1319['catalog'][key] for key in (contrl,contrl_acl)),
   's1WriterNamesAdded':sorted(s1['names']-b1319['names']),'s1WriterNamesRemoved':sorted(b1319['names']-s1['names']),
   's1WriterDefinitionsChanged':sorted(d['identity'] for d in s1['definitions'] if d not in b1319['definitions'] and d['identity'] in [x['identity'] for x in b1319['definitions']]),
   's1WriterProfileCheck':{'count':len(s1['names'])==namespace['current_write_api_schema_profile'](s1['schema'])['function_count'],
     'canonical':sha(json.dumps(s1['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s1['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s1['schema'])},
   's2WriterProfile':namespace['current_write_api_schema_profile'](s2['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's2Schema':s2['schema'],'s2ChangedCount':len(changed_objects(s1,s2)),
   's2ChangedListSha256':sha(json.dumps(changed_objects(s1,s2),separators=(',',':'))),
   's2ModifiedExisting':[key for key in changed_objects(s1,s2) if tuple(key) in s1['catalog']],
   's2ChangedKinds':sorted({key[1] for key in changed_objects(s1,s2)}),
   's2WriterUnchanged':s2['names']==s1['names'] and s2['definitions']==s1['definitions'] and s2['acl']==s1['acl'],
   's2ContrlUnchanged':all(s2['catalog'][key]==s1['catalog'][key] for key in (contrl,contrl_acl)),
   's2WriterNamesAdded':sorted(s2['names']-s1['names']),'s2WriterNamesRemoved':sorted(s1['names']-s2['names']),
   's2WriterDefinitionsChanged':sorted(d['identity'] for d in s2['definitions'] if d not in s1['definitions'] and d['identity'] in [x['identity'] for x in s1['definitions']]),
   's2WriterProfileCheck':{'count':len(s2['names'])==namespace['current_write_api_schema_profile'](s2['schema'])['function_count'],
     'canonical':sha(json.dumps(s2['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s2['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s2['schema'])},
   's3WriterProfile':namespace['current_write_api_schema_profile'](s3['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's3Schema':s3['schema'],'s3ChangedCount':len(changed_objects(s2,s3)),
   's3ChangedListSha256':sha(json.dumps(changed_objects(s2,s3),separators=(',',':'))),
   's3ModifiedExisting':[key for key in changed_objects(s2,s3) if tuple(key) in s2['catalog']],
   's3ChangedKinds':sorted({key[1] for key in changed_objects(s2,s3)}),
   's3WriterUnchanged':s3['names']==s2['names'] and s3['definitions']==s2['definitions'] and s3['acl']==s2['acl'],
   's3ContrlUnchanged':all(s3['catalog'][key]==s2['catalog'][key] for key in (contrl,contrl_acl)),
   's3WriterNamesAdded':sorted(s3['names']-s2['names']),'s3WriterNamesRemoved':sorted(s2['names']-s3['names']),
   's3WriterDefinitionsChanged':sorted(d['identity'] for d in s3['definitions'] if d not in s2['definitions'] and d['identity'] in [x['identity'] for x in s2['definitions']]),
   's3WriterProfileCheck':{'count':len(s3['names'])==namespace['current_write_api_schema_profile'](s3['schema'])['function_count'],
     'canonical':sha(json.dumps(s3['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s3['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s3['schema'])},
   's4WriterProfile':namespace['current_write_api_schema_profile'](s4['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's4Schema':s4['schema'],'s4ChangedCount':len(changed_objects(s3,s4)),
   's4ChangedListSha256':sha(json.dumps(changed_objects(s3,s4),separators=(',',':'))),
   's4ModifiedExisting':[key for key in changed_objects(s3,s4) if tuple(key) in s3['catalog']],
   's4ChangedKinds':sorted({key[1] for key in changed_objects(s3,s4)}),
   's4WriterUnchanged':s4['names']==s3['names'] and s4['definitions']==s3['definitions'] and s4['acl']==s3['acl'],
   's4ContrlUnchanged':all(s4['catalog'][key]==s3['catalog'][key] for key in (contrl,contrl_acl)),
   's4WriterNamesAdded':sorted(s4['names']-s3['names']),'s4WriterNamesRemoved':sorted(s3['names']-s4['names']),
   's4WriterDefinitionsChanged':sorted(d['identity'] for d in s4['definitions'] if d not in s3['definitions'] and d['identity'] in [x['identity'] for x in s3['definitions']]),
   's4WriterProfileCheck':{'count':len(s4['names'])==namespace['current_write_api_schema_profile'](s4['schema'])['function_count'],
     'canonical':sha(json.dumps(s4['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s4['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s4['schema'])},
   's5WriterProfile':namespace['current_write_api_schema_profile'](s5['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's5Schema':s5['schema'],'s5ChangedCount':len(changed_objects(s4,s5)),
   's5ChangedListSha256':sha(json.dumps(changed_objects(s4,s5),separators=(',',':'))),
   's5ModifiedExisting':[key for key in changed_objects(s4,s5) if tuple(key) in s4['catalog']],
   's5ChangedKinds':sorted({key[1] for key in changed_objects(s4,s5)}),
   's5WriterUnchanged':s5['names']==s4['names'] and s5['definitions']==s4['definitions'] and s5['acl']==s4['acl'],
   's5ContrlUnchanged':all(s5['catalog'][key]==s4['catalog'][key] for key in (contrl,contrl_acl)),
   's5WriterNamesAdded':sorted(s5['names']-s4['names']),'s5WriterNamesRemoved':sorted(s4['names']-s5['names']),
   's5WriterDefinitionsChanged':sorted(d['identity'] for d in s5['definitions'] if d not in s4['definitions'] and d['identity'] in [x['identity'] for x in s4['definitions']]),
   's5WriterProfileCheck':{'count':len(s5['names'])==namespace['current_write_api_schema_profile'](s5['schema'])['function_count'],
     'canonical':sha(json.dumps(s5['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s5['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s5['schema'])},
   's6WriterProfile':namespace['current_write_api_schema_profile'](s6['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's6Schema':s6['schema'],'s6ChangedCount':len(changed_objects(s5,s6)),
   's6ChangedListSha256':sha(json.dumps(changed_objects(s5,s6),separators=(',',':'))),
   's6ModifiedExisting':[key for key in changed_objects(s5,s6) if tuple(key) in s5['catalog']],
   's6ChangedKinds':sorted({key[1] for key in changed_objects(s5,s6)}),
   's6WriterUnchanged':s6['names']==s5['names'] and s6['definitions']==s5['definitions'] and s6['acl']==s5['acl'],
   's6ContrlUnchanged':all(s6['catalog'][key]==s5['catalog'][key] for key in (contrl,contrl_acl)),
   's6WriterNamesAdded':sorted(s6['names']-s5['names']),'s6WriterNamesRemoved':sorted(s5['names']-s6['names']),
   's6WriterDefinitionsChanged':sorted(d['identity'] for d in s6['definitions'] if d not in s5['definitions'] and d['identity'] in [x['identity'] for x in s5['definitions']]),
   's6WriterProfileCheck':{'count':len(s6['names'])==namespace['current_write_api_schema_profile'](s6['schema'])['function_count'],
     'canonical':sha(json.dumps(s6['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s6['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s6['schema'])},
   's7WriterProfile':namespace['current_write_api_schema_profile'](s7['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's7Schema':s7['schema'],'s7ChangedCount':len(changed_objects(s6,s7)),
   's7ChangedListSha256':sha(json.dumps(changed_objects(s6,s7),separators=(',',':'))),
   's7ModifiedExisting':[key for key in changed_objects(s6,s7) if tuple(key) in s6['catalog']],
   's7ChangedKinds':sorted({key[1] for key in changed_objects(s6,s7)}),
   's7WriterUnchanged':s7['names']==s6['names'] and s7['definitions']==s6['definitions'] and s7['acl']==s6['acl'],
   's7ContrlUnchanged':all(s7['catalog'][key]==s6['catalog'][key] for key in (contrl,contrl_acl)),
   's7WriterNamesAdded':sorted(s7['names']-s6['names']),'s7WriterNamesRemoved':sorted(s6['names']-s7['names']),
   's7WriterDefinitionsChanged':sorted(d['identity'] for d in s7['definitions'] if d not in s6['definitions'] and d['identity'] in [x['identity'] for x in s6['definitions']]),
   's7WriterProfileCheck':{'count':len(s7['names'])==namespace['current_write_api_schema_profile'](s7['schema'])['function_count'],
     'canonical':sha(json.dumps(s7['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s7['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s7['schema'])},
   's8WriterProfile':namespace['current_write_api_schema_profile'](s8['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's8Schema':s8['schema'],'s8ChangedCount':len(changed_objects(s7,s8)),
   's8ChangedListSha256':sha(json.dumps(changed_objects(s7,s8),separators=(',',':'))),
   's8ModifiedExisting':[key for key in changed_objects(s7,s8) if tuple(key) in s7['catalog']],
   's8ChangedKinds':sorted({key[1] for key in changed_objects(s7,s8)}),
   's8WriterUnchanged':s8['names']==s7['names'] and s8['definitions']==s7['definitions'] and s8['acl']==s7['acl'],
   's8ContrlUnchanged':all(s8['catalog'][key]==s7['catalog'][key] for key in (contrl,contrl_acl)),
   's8WriterNamesAdded':sorted(s8['names']-s7['names']),'s8WriterNamesRemoved':sorted(s7['names']-s8['names']),
   's8WriterDefinitionsChanged':sorted(d['identity'] for d in s8['definitions'] if d not in s7['definitions'] and d['identity'] in [x['identity'] for x in s7['definitions']]),
   's8WriterProfileCheck':{'count':len(s8['names'])==namespace['current_write_api_schema_profile'](s8['schema'])['function_count'],
     'canonical':sha(json.dumps(s8['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s8['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s8['schema'])},
   's9WriterProfile':namespace['current_write_api_schema_profile'](s9['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's9Schema':s9['schema'],'s9ChangedCount':len(changed_objects(s8,s9)),
   's9ChangedListSha256':sha(json.dumps(changed_objects(s8,s9),separators=(',',':'))),
   's9ModifiedExisting':[key for key in changed_objects(s8,s9) if tuple(key) in s8['catalog']],
   's9ChangedKinds':sorted({key[1] for key in changed_objects(s8,s9)}),
   's9WriterUnchanged':s9['names']==s8['names'] and s9['definitions']==s8['definitions'] and s9['acl']==s8['acl'],
   's9ContrlUnchanged':all(s9['catalog'][key]==s8['catalog'][key] for key in (contrl,contrl_acl)),
   's9WriterNamesAdded':sorted(s9['names']-s8['names']),'s9WriterNamesRemoved':sorted(s8['names']-s9['names']),
   's9WriterDefinitionsChanged':sorted(d['identity'] for d in s9['definitions'] if d not in s8['definitions'] and d['identity'] in [x['identity'] for x in s8['definitions']]),
   's9WriterProfileCheck':{'count':len(s9['names'])==namespace['current_write_api_schema_profile'](s9['schema'])['function_count'],
     'canonical':sha(json.dumps(s9['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s9['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s9['schema'])},
   's10WriterProfile':namespace['current_write_api_schema_profile'](s10['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's10Schema':s10['schema'],'s10ChangedCount':len(changed_objects(s9,s10)),
   's10ChangedListSha256':sha(json.dumps(changed_objects(s9,s10),separators=(',',':'))),
   's10ModifiedExisting':[key for key in changed_objects(s9,s10) if tuple(key) in s9['catalog']],
   's10ChangedKinds':sorted({key[1] for key in changed_objects(s9,s10)}),
   's10WriterUnchanged':s10['names']==s9['names'] and s10['definitions']==s9['definitions'] and s10['acl']==s9['acl'],
   's10ContrlUnchanged':all(s10['catalog'][key]==s9['catalog'][key] for key in (contrl,contrl_acl)),
   's10WriterNamesAdded':sorted(s10['names']-s9['names']),'s10WriterNamesRemoved':sorted(s9['names']-s10['names']),
   's10WriterDefinitionsChanged':sorted(d['identity'] for d in s10['definitions'] if d not in s9['definitions'] and d['identity'] in [x['identity'] for x in s9['definitions']]),
   's10WriterProfileCheck':{'count':len(s10['names'])==namespace['current_write_api_schema_profile'](s10['schema'])['function_count'],
     'canonical':sha(json.dumps(s10['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s10['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s10['schema'])},
   's11WriterProfile':namespace['current_write_api_schema_profile'](s11['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's11Schema':s11['schema'],'s11ChangedCount':len(changed_objects(s10,s11)),
   's11ChangedListSha256':sha(json.dumps(changed_objects(s10,s11),separators=(',',':'))),
   's11ModifiedExisting':[key for key in changed_objects(s10,s11) if tuple(key) in s10['catalog']],
   's11ChangedKinds':sorted({key[1] for key in changed_objects(s10,s11)}),
   's11WriterUnchanged':s11['names']==s10['names'] and s11['definitions']==s10['definitions'] and s11['acl']==s10['acl'],
   's11ContrlUnchanged':all(s11['catalog'][key]==s10['catalog'][key] for key in (contrl,contrl_acl)),
   's11WriterNamesAdded':sorted(s11['names']-s10['names']),'s11WriterNamesRemoved':sorted(s10['names']-s11['names']),
   's11WriterDefinitionsChanged':sorted(d['identity'] for d in s11['definitions'] if d not in s10['definitions'] and d['identity'] in [x['identity'] for x in s10['definitions']]),
   's11WriterProfileCheck':{'count':len(s11['names'])==namespace['current_write_api_schema_profile'](s11['schema'])['function_count'],
     'canonical':sha(json.dumps(s11['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s11['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s11['schema'])},
   's12WriterProfile':namespace['current_write_api_schema_profile'](s12['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's12Schema':s12['schema'],'s12ChangedCount':len(changed_objects(s11,s12)),
   's12ChangedListSha256':sha(json.dumps(changed_objects(s11,s12),separators=(',',':'))),
   's12ModifiedExisting':[key for key in changed_objects(s11,s12) if tuple(key) in s11['catalog']],
   's12ChangedKinds':sorted({key[1] for key in changed_objects(s11,s12)}),
   's12WriterUnchanged':s12['names']==s11['names'] and s12['definitions']==s11['definitions'] and s12['acl']==s11['acl'],
   's12ContrlUnchanged':all(s12['catalog'][key]==s11['catalog'][key] for key in (contrl,contrl_acl)),
   's12WriterNamesAdded':sorted(s12['names']-s11['names']),'s12WriterNamesRemoved':sorted(s11['names']-s12['names']),
   's12WriterDefinitionsChanged':sorted(d['identity'] for d in s12['definitions'] if d not in s11['definitions'] and d['identity'] in [x['identity'] for x in s11['definitions']]),
   's12WriterProfileCheck':{'count':len(s12['names'])==namespace['current_write_api_schema_profile'](s12['schema'])['function_count'],
     'canonical':sha(json.dumps(s12['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s12['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s12['schema'])},
   's13WriterProfile':namespace['current_write_api_schema_profile'](s13['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's13Schema':s13['schema'],'s13ChangedCount':len(changed_objects(s12,s13)),
   's13ChangedListSha256':sha(json.dumps(changed_objects(s12,s13),separators=(',',':'))),
   's13ModifiedExistingCount':len([key for key in changed_objects(s12,s13) if tuple(key) in s12['catalog']]),
   's13OnlyApiTruncateRevoked':all(s13['catalog'].get(tuple(key))==revoke_api_truncate(s12['catalog'].get(tuple(key)) or '') for key in changed_objects(s12,s13)),
   's13ChangedKinds':sorted({key[1] for key in changed_objects(s12,s13)}),
   's13WriterUnchanged':s13['names']==s12['names'] and s13['definitions']==s12['definitions'] and s13['acl']==s12['acl'],
   's13ContrlUnchanged':all(s13['catalog'][key]==s12['catalog'][key] for key in (contrl,contrl_acl)),
   's13WriterNamesAdded':sorted(s13['names']-s12['names']),'s13WriterNamesRemoved':sorted(s12['names']-s13['names']),
   's13WriterDefinitionsChanged':sorted(d['identity'] for d in s13['definitions'] if d not in s12['definitions'] and d['identity'] in [x['identity'] for x in s12['definitions']]),
   's13WriterProfileCheck':{'count':len(s13['names'])==namespace['current_write_api_schema_profile'](s13['schema'])['function_count'],
     'canonical':sha(json.dumps(s13['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s13['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s13['schema'])},
   's14WriterProfile':namespace['current_write_api_schema_profile'](s14['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's14Schema':s14['schema'],'s14ChangedCount':len(changed_objects(s13,s14)),
   's14ChangedListSha256':sha(json.dumps(changed_objects(s13,s14),separators=(',',':'))),
   's14ModifiedExistingCount':len([key for key in changed_objects(s13,s14) if tuple(key) in s13['catalog']]),
   's14ChangedList':changed_objects(s13,s14),
   's14ChangedKinds':sorted({key[1] for key in changed_objects(s13,s14)}),
   's14WriterUnchanged':s14['names']==s13['names'] and s14['definitions']==s13['definitions'] and s14['acl']==s13['acl'],
   's14ContrlUnchanged':all(s14['catalog'][key]==s13['catalog'][key] for key in (contrl,contrl_acl)),
   's14WriterNamesAdded':sorted(s14['names']-s13['names']),'s14WriterNamesRemoved':sorted(s13['names']-s14['names']),
   's14WriterDefinitionsChanged':sorted(d['identity'] for d in s14['definitions'] if d not in s13['definitions'] and d['identity'] in [x['identity'] for x in s13['definitions']]),
   's14WriterProfileCheck':{'count':len(s14['names'])==namespace['current_write_api_schema_profile'](s14['schema'])['function_count'],
     'canonical':sha(json.dumps(s14['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s14['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s14['schema'])},
   's15WriterProfile':namespace['current_write_api_schema_profile'](s15['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's15Schema':s15['schema'],'s15ChangedCount':len(changed_objects(s14,s15)),
   's15ChangedListSha256':sha(json.dumps(changed_objects(s14,s15),separators=(',',':'))),
   's15ModifiedExistingCount':len([key for key in changed_objects(s14,s15) if tuple(key) in s14['catalog']]),
   's15ChangedList':changed_objects(s14,s15),
   's15ChangedKinds':sorted({key[1] for key in changed_objects(s14,s15)}),
   's15WriterUnchanged':s15['names']==s14['names'] and s15['definitions']==s14['definitions'] and s15['acl']==s14['acl'],
   's15ContrlUnchanged':all(s15['catalog'][key]==s14['catalog'][key] for key in (contrl,contrl_acl)),
   's15WriterNamesAdded':sorted(s15['names']-s14['names']),'s15WriterNamesRemoved':sorted(s14['names']-s15['names']),
   's15WriterDefinitionsChanged':sorted(d['identity'] for d in s15['definitions'] if d not in s14['definitions'] and d['identity'] in [x['identity'] for x in s14['definitions']]),
   's15WriterProfileCheck':{'count':len(s15['names'])==namespace['current_write_api_schema_profile'](s15['schema'])['function_count'],
     'canonical':sha(json.dumps(s15['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s15['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s15['schema'])},
   's16WriterProfile':namespace['current_write_api_schema_profile'](s16['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's16Schema':s16['schema'],'s16ChangedCount':len(changed_objects(s15,s16)),
   's16ChangedListSha256':sha(json.dumps(changed_objects(s15,s16),separators=(',',':'))),
   's16ModifiedExistingCount':len([key for key in changed_objects(s15,s16) if tuple(key) in s15['catalog']]),
   's16ChangedList':changed_objects(s15,s16),
   's16ChangedKinds':sorted({key[1] for key in changed_objects(s15,s16)}),
   's16WriterUnchanged':s16['names']==s15['names'] and s16['definitions']==s15['definitions'] and s16['acl']==s15['acl'],
   's16ContrlUnchanged':all(s16['catalog'][key]==s15['catalog'][key] for key in (contrl,contrl_acl)),
   's16WriterNamesAdded':sorted(s16['names']-s15['names']),'s16WriterNamesRemoved':sorted(s15['names']-s16['names']),
   's16WriterDefinitionsChanged':sorted(d['identity'] for d in s16['definitions'] if d not in s15['definitions'] and d['identity'] in [x['identity'] for x in s15['definitions']]),
   's16WriterProfileCheck':{'count':len(s16['names'])==namespace['current_write_api_schema_profile'](s16['schema'])['function_count'],
     'canonical':sha(json.dumps(s16['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s16['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s16['schema'])},
   's17WriterProfile':namespace['current_write_api_schema_profile'](s17['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's17Schema':s17['schema'],'s17ChangedCount':len(changed_objects(s16,s17)),
   's17ChangedListSha256':sha(json.dumps(changed_objects(s16,s17),separators=(',',':'))),
   's17ModifiedExistingCount':len([key for key in changed_objects(s16,s17) if tuple(key) in s16['catalog']]),
   's17ChangedList':changed_objects(s16,s17),
   's17ChangedKinds':sorted({key[1] for key in changed_objects(s16,s17)}),
   's17WriterUnchanged':s17['names']==s16['names'] and s17['definitions']==s16['definitions'] and s17['acl']==s16['acl'],
   's17ContrlUnchanged':all(s17['catalog'][key]==s16['catalog'][key] for key in (contrl,contrl_acl)),
   's17WriterNamesAdded':sorted(s17['names']-s16['names']),'s17WriterNamesRemoved':sorted(s16['names']-s17['names']),
   's17WriterDefinitionsChanged':sorted(d['identity'] for d in s17['definitions'] if d not in s16['definitions'] and d['identity'] in [x['identity'] for x in s16['definitions']]),
   's17WriterProfileCheck':{'count':len(s17['names'])==namespace['current_write_api_schema_profile'](s17['schema'])['function_count'],
     'canonical':sha(json.dumps(s17['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s17['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s17['schema'])},
   's18WriterProfile':namespace['current_write_api_schema_profile'](s18['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's18Schema':s18['schema'],'s18ChangedCount':len(changed_objects(s17,s18)),
   's18ChangedListSha256':sha(json.dumps(changed_objects(s17,s18),separators=(',',':'))),
   's18ModifiedExistingCount':len([key for key in changed_objects(s17,s18) if tuple(key) in s17['catalog']]),
   's18ChangedList':changed_objects(s17,s18),
   's18ChangedKinds':sorted({key[1] for key in changed_objects(s17,s18)}),
   's18WriterUnchanged':s18['names']==s17['names'] and s18['definitions']==s17['definitions'] and s18['acl']==s17['acl'],
   's18ContrlUnchanged':all(s18['catalog'][key]==s17['catalog'][key] for key in (contrl,contrl_acl)),
   's18WriterNamesAdded':sorted(s18['names']-s17['names']),'s18WriterNamesRemoved':sorted(s17['names']-s18['names']),
   's18WriterDefinitionsChanged':sorted(d['identity'] for d in s18['definitions'] if d not in s17['definitions'] and d['identity'] in [x['identity'] for x in s17['definitions']]),
   's18WriterProfileCheck':{'count':len(s18['names'])==namespace['current_write_api_schema_profile'](s18['schema'])['function_count'],
     'canonical':sha(json.dumps(s18['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s18['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s18['schema'])},
   's19WriterProfile':namespace['current_write_api_schema_profile'](s19['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's19Schema':s19['schema'],'s19ChangedCount':len(changed_objects(s18,s19)),
   's19ChangedListSha256':sha(json.dumps(changed_objects(s18,s19),separators=(',',':'))),
   's19ModifiedExistingCount':len([key for key in changed_objects(s18,s19) if tuple(key) in s18['catalog']]),
   's19ChangedList':changed_objects(s18,s19),
   's19ChangedKinds':sorted({key[1] for key in changed_objects(s18,s19)}),
   's19WriterUnchanged':s19['names']==s18['names'] and s19['definitions']==s18['definitions'] and s19['acl']==s18['acl'],
   's19ContrlUnchanged':all(s19['catalog'][key]==s18['catalog'][key] for key in (contrl,contrl_acl)),
   's19WriterNamesAdded':sorted(s19['names']-s18['names']),'s19WriterNamesRemoved':sorted(s18['names']-s19['names']),
   's19WriterDefinitionsChanged':sorted(d['identity'] for d in s19['definitions'] if d not in s18['definitions'] and d['identity'] in [x['identity'] for x in s18['definitions']]),
   's19WriterProfileCheck':{'count':len(s19['names'])==namespace['current_write_api_schema_profile'](s19['schema'])['function_count'],
     'canonical':sha(json.dumps(s19['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s19['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s19['schema'])},
   's20WriterProfile':namespace['current_write_api_schema_profile'](s20['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's20Schema':s20['schema'],'s20ChangedCount':len(changed_objects(s19,s20)),
   's20ChangedListSha256':sha(json.dumps(changed_objects(s19,s20),separators=(',',':'))),
   's20ModifiedExistingCount':len([key for key in changed_objects(s19,s20) if tuple(key) in s19['catalog']]),
   's20ChangedList':changed_objects(s19,s20),
   's20ChangedKinds':sorted({key[1] for key in changed_objects(s19,s20)}),
   's20WriterUnchanged':s20['names']==s19['names'] and s20['definitions']==s19['definitions'] and s20['acl']==s19['acl'],
   's20ContrlUnchanged':all(s20['catalog'][key]==s19['catalog'][key] for key in (contrl,contrl_acl)),
   's20WriterNamesAdded':sorted(s20['names']-s19['names']),'s20WriterNamesRemoved':sorted(s19['names']-s20['names']),
   's20WriterDefinitionsChanged':sorted(d['identity'] for d in s20['definitions'] if d not in s19['definitions'] and d['identity'] in [x['identity'] for x in s19['definitions']]),
   's20WriterProfileCheck':{'count':len(s20['names'])==namespace['current_write_api_schema_profile'](s20['schema'])['function_count'],
     'canonical':sha(json.dumps(s20['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s20['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s20['schema'])},
   's28Schema':s28['schema'],
   's28ChangedList':changed_objects(s27,s28),
   's28Modified':[key for key in changed_objects(s27,s28) if tuple(key) in s27['catalog']],
   's28WriterUnchanged':all(s27[k]==s28[k] for k in ('definitions','names','acl')) and len(s28['names'])==259,
   's28ProfileUnchanged':namespace['current_write_api_schema_profile'](s27['schema'])==namespace['current_write_api_schema_profile'](s28['schema']),
   's29Schema':s29['schema'],
   's29ChangedList':changed_objects(s28,s29),
   's29Modified':[key for key in changed_objects(s28,s29) if tuple(key) in s28['catalog']],
   's29WriterUnchanged':all(s28[k]==s29[k] for k in ('definitions','names','acl')) and len(s29['names'])==259,
   's29ProfileUnchanged':namespace['current_write_api_schema_profile'](s28['schema'])==namespace['current_write_api_schema_profile'](s29['schema']),
   's30Schema':s30['schema'],
   's30ChangedList':changed_objects(s29,s30),
   's30Modified':[key for key in changed_objects(s29,s30) if tuple(key) in s29['catalog']],
   's30WriterUnchanged':all(s29[k]==s30[k] for k in ('definitions','names','acl')) and len(s30['names'])==259,
   's30ProfileDelta':namespace['current_write_api_schema_profile'](s29['schema'])['before_catalog_sha256']=='2bcc1d0a576aa5a32adefc7c81e26a65b334b154ba3e206b98216d6e2b16add5'
     and namespace['current_write_api_schema_profile'](s30['schema'])==dict(namespace['current_write_api_schema_profile'](s29['schema']),before_catalog_sha256='ef24920866ef80ac9837ba53d257a4d78a4c49c7205658689b60ef8d918e0042'),
   's31Schema':s31['schema'],
   's31ChangedList':changed_objects(s30,s31),
   's31Modified':[key for key in changed_objects(s30,s31) if tuple(key) in s30['catalog']],
   's31WriterUnchanged':all(s30[k]==s31[k] for k in ('definitions','names','acl')) and len(s31['names'])==259,
   's31ProfileUnchanged':namespace['current_write_api_schema_profile'](s30['schema'])==namespace['current_write_api_schema_profile'](s31['schema']),
   's32Schema':s32['schema'],
   's32ChangedList':changed_objects(s31,s32),
   's32Modified':[key for key in changed_objects(s31,s32) if tuple(key) in s31['catalog']],
   's32WriterUnchanged':all(s31[k]==s32[k] for k in ('definitions','names','acl')) and len(s32['names'])==259,
   's32ProfileUnchanged':namespace['current_write_api_schema_profile'](s31['schema'])==namespace['current_write_api_schema_profile'](s32['schema']),
   's33Schema':s33['schema'],
   's33ChangedList':changed_objects(s32,s33),
   's33Modified':[key for key in changed_objects(s32,s33) if tuple(key) in s32['catalog']],
   's33WriterUnchanged':all(s32[k]==s33[k] for k in ('definitions','names','acl')) and len(s33['names'])==259,
   's33ProfileUnchanged':namespace['current_write_api_schema_profile'](s32['schema'])==namespace['current_write_api_schema_profile'](s33['schema']),
   's34Schema':s34['schema'],
   's34ChangedList':changed_objects(s33,s34),
   's34Modified':[key for key in changed_objects(s33,s34) if tuple(key) in s33['catalog']],
   's34WriterUnchanged':all(s33[k]==s34[k] for k in ('definitions','names','acl')) and len(s34['names'])==259,
   's34ProfileUnchanged':namespace['current_write_api_schema_profile'](s33['schema'])==namespace['current_write_api_schema_profile'](s34['schema']),
   's35Schema':s35['schema'],
   's35ChangedList':changed_objects(s34,s35),
   's35Modified':[key for key in changed_objects(s34,s35) if tuple(key) in s34['catalog']],
   's35WriterUnchanged':all(s34[k]==s35[k] for k in ('definitions','names','acl')) and len(s35['names'])==259,
   's35ProfileUnchanged':namespace['current_write_api_schema_profile'](s34['schema'])==namespace['current_write_api_schema_profile'](s35['schema']),
   's36Schema':s36['schema'],
   's36ChangedList':changed_objects(s35,s36),
   's36Modified':[key for key in changed_objects(s35,s36) if tuple(key) in s35['catalog']],
   's36WriterUnchanged':all(s35[k]==s36[k] for k in ('definitions','names','acl')) and len(s36['names'])==259,
   's36ProfileUnchanged':namespace['current_write_api_schema_profile'](s35['schema'])==namespace['current_write_api_schema_profile'](s36['schema']),
   's37Schema':s37['schema'],
   's37ChangedList':changed_objects(s36,s37),
   's37Modified':[key for key in changed_objects(s36,s37) if tuple(key) in s36['catalog']],
   's37WriterUnchanged':all(s36[k]==s37[k] for k in ('definitions','names','acl')) and len(s37['names'])==259,
   's37ProfileUnchanged':namespace['current_write_api_schema_profile'](s36['schema'])==namespace['current_write_api_schema_profile'](s37['schema']),
   's38Schema':s38['schema'],
   's38ChangedList':changed_objects(s37,s38),
   's38Added':[key for key in changed_objects(s37,s38) if tuple(key) not in s37['catalog']],
   's38Removed':[key for key in changed_objects(s37,s38) if tuple(key) not in s38['catalog']],
   's38WriterNamesAndAclUnchanged':s38['names']==s37['names'] and s38['acl']==s37['acl'] and len(s38['names'])==259,
   's38WriterDefinitionsChanged':[d['identity'] for d in s38['definitions'] if d not in s37['definitions']],
   's38ProjectionOnlyAcceptsAnswers':(lambda key:s37['catalog'][key].count("m.contrl_status IS DISTINCT FROM 'received' THEN")==1
     and s38['catalog'][key]==s37['catalog'][key].replace("m.contrl_status IS DISTINCT FROM 'received' THEN","(m.contrl_status IN ('received','accepted','rejected')) IS NOT TRUE THEN",1)
     and sha(s38['catalog'][key].split('AS $_$',1)[1].rsplit('$_$;',1)[0])==namespace['current_write_api_schema_profile'](s38['schema'])['projection_successor_body'])(
       ('public','FUNCTION','ediel_project_accepted_source_state_v1(uuid, text, uuid, uuid, text)')),
   's38WriterProfileCheck':{'canonical':sha(json.dumps(s38['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s38['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s38['schema']).items() if namespace['current_write_api_schema_profile'](s37['schema']).get(k)!=v}},
   's39Schema':s39['schema'],
   's39ChangedList':changed_objects(s38,s39),
   's39Modified':[key for key in changed_objects(s38,s39) if tuple(key) in s38['catalog'] and tuple(key) in s39['catalog']],
   's39Removed':[key for key in changed_objects(s38,s39) if tuple(key) not in s39['catalog']],
   's39WriterNamesAndAclUnchanged':s39['names']==s38['names'] and s39['acl']==s38['acl'] and len(s39['names'])==259,
   's39WriterDefinitionsChanged':[d['identity'] for d in s39['definitions'] if d not in s38['definitions']],
   's39SelectionBodies':[sha(x['catalog'][('gridex_unattributed_intake','FUNCTION','selection_v1(public.inbound_ediel_parse_results)')].split('AS $$',1)[1].rsplit('$$;',1)[0]) for x in (s38,s39)],
   's39WriterProfileCheck':{'canonical':sha(json.dumps(s39['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s39['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s39['schema']).items() if namespace['current_write_api_schema_profile'](s38['schema']).get(k)!=v}},
   's40Schema':s40['schema'],
   's40ChangedList':changed_objects(s39,s40),
   's40Modified':[key for key in changed_objects(s39,s40) if tuple(key) in s39['catalog'] and tuple(key) in s40['catalog']],
   's40Removed':[key for key in changed_objects(s39,s40) if tuple(key) not in s40['catalog']],
   's40WriterUnchanged':s40['names']==s39['names'] and s40['acl']==s39['acl'] and s40['definitions']==s39['definitions'],
   's40WriterProfileCheck':{'canonical':sha(json.dumps(s40['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s40['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s40['schema']).items() if namespace['current_write_api_schema_profile'](s39['schema']).get(k)!=v}},
   's41Schema':s41['schema'],
   's41ChangedList':changed_objects(s40,s41),
   's41Modified':[key for key in changed_objects(s40,s41) if tuple(key) in s40['catalog'] and tuple(key) in s41['catalog']],
   's41Removed':[key for key in changed_objects(s40,s41) if tuple(key) not in s41['catalog']],
   's41WriterUnchanged':s41['names']==s40['names'] and s41['acl']==s40['acl'] and s41['definitions']==s40['definitions'],
   's41WriterProfileCheck':{'canonical':sha(json.dumps(s41['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s41['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s41['schema']).items() if namespace['current_write_api_schema_profile'](s40['schema']).get(k)!=v}},
   's42Schema':s42['schema'],
   's42ChangedList':changed_objects(s41,s42),
   's42Modified':[key for key in changed_objects(s41,s42) if tuple(key) in s41['catalog'] and tuple(key) in s42['catalog']],
   's42Removed':[key for key in changed_objects(s41,s42) if tuple(key) not in s42['catalog']],
   's42WriterUnchanged':s42['names']==s41['names'] and s42['acl']==s41['acl'] and s42['definitions']==s41['definitions'],
   's42WriterProfileCheck':{'canonical':sha(json.dumps(s42['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s42['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s42['schema']).items() if namespace['current_write_api_schema_profile'](s41['schema']).get(k)!=v}},
   's43Schema':s43['schema'],
   's43ChangedList':changed_objects(s42,s43),
   's43Modified':[key for key in changed_objects(s42,s43) if tuple(key) in s42['catalog'] and tuple(key) in s43['catalog']],
   's43Removed':[key for key in changed_objects(s42,s43) if tuple(key) not in s43['catalog']],
   's43WriterUnchanged':s43['names']==s42['names'] and s43['acl']==s42['acl'] and s43['definitions']==s42['definitions'],
   's43WriterProfileCheck':{'canonical':sha(json.dumps(s43['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s43['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s43['schema']).items() if namespace['current_write_api_schema_profile'](s42['schema']).get(k)!=v}},
   's44Schema':s44['schema'],
   's44ChangedList':changed_objects(s43,s44),
   's44Modified':[key for key in changed_objects(s43,s44) if tuple(key) in s43['catalog'] and tuple(key) in s44['catalog']],
   's44Removed':[key for key in changed_objects(s43,s44) if tuple(key) not in s44['catalog']],
   's44WriterNamesAdded':[sorted(set(s44['names'])-set(s43['names'])),sorted(set(s43['names'])-set(s44['names'])),len(s44['names'])],
   's44WriterAclChanged':[list(k) for k in sorted(set(s44['acl'])|set(s43['acl'])) if s44['acl'].get(k)!=s43['acl'].get(k)],
   's44WriterDefinitionsChanged':[list(d['identity']) for d in s44['definitions'] if d not in s43['definitions']],
   's44WriterProfileCheck':{'canonical':sha(json.dumps(s44['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s44['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s44['schema']).items() if namespace['current_write_api_schema_profile'](s43['schema']).get(k)!=v}},
   's45Schema':s45['schema'],
   's45ChangedList':changed_objects(s44,s45),
   's45Modified':[key for key in changed_objects(s44,s45) if tuple(key) in s44['catalog'] and tuple(key) in s45['catalog']],
   's45Removed':[key for key in changed_objects(s44,s45) if tuple(key) not in s45['catalog']],
   's45WriterNamesAdded':[sorted(set(s45['names'])-set(s44['names'])),sorted(set(s44['names'])-set(s45['names'])),len(s45['names'])],
   's45WriterAclChanged':[list(k) for k in sorted(set(s45['acl'])|set(s44['acl'])) if s45['acl'].get(k)!=s44['acl'].get(k)],
   's45WriterDefinitionsChanged':[list(d['identity']) for d in s45['definitions'] if d not in s44['definitions']],
   's45WriterProfileCheck':{'canonical':sha(json.dumps(s45['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s45['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s45['schema']).items() if namespace['current_write_api_schema_profile'](s44['schema']).get(k)!=v}},
   's46Schema':s46['schema'],
   's46ChangedList':changed_objects(s45,s46),
   's46Modified':[key for key in changed_objects(s45,s46) if tuple(key) in s45['catalog'] and tuple(key) in s46['catalog']],
   's46Removed':[key for key in changed_objects(s45,s46) if tuple(key) not in s46['catalog']],
   's46WriterNamesAdded':[sorted(set(s46['names'])-set(s45['names'])),sorted(set(s45['names'])-set(s46['names'])),len(s46['names'])],
   's46WriterAclChanged':[list(k) for k in sorted(set(s46['acl'])|set(s45['acl'])) if s46['acl'].get(k)!=s45['acl'].get(k)],
   's46WriterDefinitionsChanged':sorted(list(d['identity']) for d in s46['definitions'] if d not in s45['definitions']),
   's46WriterProfileCheck':{'canonical':sha(json.dumps(s46['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s46['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s46['schema']).items() if namespace['current_write_api_schema_profile'](s45['schema']).get(k)!=v}},
   's47Schema':s47['schema'],
   's47ChangedList':changed_objects(s46,s47),
   's47Modified':[key for key in changed_objects(s46,s47) if tuple(key) in s46['catalog'] and tuple(key) in s47['catalog']],
   's47Removed':[key for key in changed_objects(s46,s47) if tuple(key) not in s47['catalog']],
   's47WriterNamesAdded':[sorted(set(s47['names'])-set(s46['names'])),sorted(set(s46['names'])-set(s47['names'])),len(s47['names'])],
   's47WriterAclChanged':[list(k) for k in sorted(set(s47['acl'])|set(s46['acl'])) if s47['acl'].get(k)!=s46['acl'].get(k)],
   's47WriterDefinitionsChanged':sorted(list(d['identity']) for d in s47['definitions'] if d not in s46['definitions']),
   's47WriterProfileCheck':{'canonical':sha(json.dumps(s47['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s47['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s47['schema']).items() if namespace['current_write_api_schema_profile'](s46['schema']).get(k)!=v}},
   's48Schema':s48['schema'],
   's48ChangedList':changed_objects(s47,s48),
   's48Modified':[key for key in changed_objects(s47,s48) if tuple(key) in s47['catalog'] and tuple(key) in s48['catalog']],
   's48Removed':[key for key in changed_objects(s47,s48) if tuple(key) not in s48['catalog']],
   's48WriterNamesAndAclUnchanged':s48['names']==s47['names'] and s48['acl']==s47['acl'],
   's48WriterDefinitionsChanged':sorted(list(d['identity']) for d in s48['definitions'] if d not in s47['definitions']),
   's48WriterProfileCheck':{'canonical':sha(json.dumps(s48['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s48['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s48['schema']).items() if namespace['current_write_api_schema_profile'](s47['schema']).get(k)!=v}},
   's49Schema':s49['schema'],
   's49ChangedList':changed_objects(s48,s49),
   's49Modified':[key for key in changed_objects(s48,s49) if tuple(key) in s48['catalog'] and tuple(key) in s49['catalog']],
   's49Removed':[key for key in changed_objects(s48,s49) if tuple(key) not in s49['catalog']],
   's49WriterUnchanged':s49['names']==s48['names'] and s49['acl']==s48['acl'] and s49['definitions']==s48['definitions'],
   's49WriterProfileCheck':{'canonical':sha(json.dumps(s49['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s49['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s49['schema']).items() if namespace['current_write_api_schema_profile'](s48['schema']).get(k)!=v}},
   's50Schema':s50['schema'],
   's50ChangedList':changed_objects(s49,s50),
   's50Modified':[key for key in changed_objects(s49,s50) if tuple(key) in s49['catalog'] and tuple(key) in s50['catalog']],
   's50Removed':[key for key in changed_objects(s49,s50) if tuple(key) not in s50['catalog']],
   's50WriterUnchanged':s50['names']==s49['names'] and s50['acl']==s49['acl'] and s50['definitions']==s49['definitions'],
   's50WriterProfileCheck':{'canonical':sha(json.dumps(s50['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s50['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s50['schema']).items() if namespace['current_write_api_schema_profile'](s49['schema']).get(k)!=v}},
   's51Schema':s51['schema'],
   's51ChangedList':changed_objects(s50,s51),
   's51Modified':[key for key in changed_objects(s50,s51) if tuple(key) in s50['catalog'] and tuple(key) in s51['catalog']],
   's51Removed':[key for key in changed_objects(s50,s51) if tuple(key) not in s51['catalog']],
   's51WriterNamesAdded':[sorted(set(s51['names'])-set(s50['names'])),sorted(set(s50['names'])-set(s51['names'])),len(s51['names'])],
   's51WriterAclChanged':[list(k) for k in sorted(set(s51['acl'])|set(s50['acl'])) if s51['acl'].get(k)!=s50['acl'].get(k)],
   's51WriterDefinitionsChanged':sorted(list(d['identity']) for d in s51['definitions'] if d not in s50['definitions']),
   's51WriterProfileCheck':{'canonical':sha(json.dumps(s51['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s51['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s51['schema']).items() if namespace['current_write_api_schema_profile'](s50['schema']).get(k)!=v}},
   's52Schema':s52['schema'],
   's52ChangedList':changed_objects(s51,s52),
   's52Modified':[key for key in changed_objects(s51,s52) if tuple(key) in s51['catalog'] and tuple(key) in s52['catalog']],
   's52Removed':[key for key in changed_objects(s51,s52) if tuple(key) not in s52['catalog']],
   's52WriterUnchanged':s52['names']==s51['names'] and s52['acl']==s51['acl'] and s52['definitions']==s51['definitions'],
   's52WriterProfileCheck':{'canonical':sha(json.dumps(s52['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s52['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s52['schema']).items() if namespace['current_write_api_schema_profile'](s51['schema']).get(k)!=v}},
   's53Schema':s53['schema'],
   's53ChangedList':changed_objects(s52,s53),
   's53Modified':[key for key in changed_objects(s52,s53) if tuple(key) in s52['catalog'] and tuple(key) in s53['catalog']],
   's53Removed':[key for key in changed_objects(s52,s53) if tuple(key) not in s53['catalog']],
   's53WriterNamesAdded':[sorted(set(s53['names'])-set(s52['names'])),sorted(set(s52['names'])-set(s53['names'])),len(s53['names'])],
   's53WriterAclChanged':[list(k) for k in sorted(set(s53['acl'])|set(s52['acl'])) if s53['acl'].get(k)!=s52['acl'].get(k)],
   's53WriterDefinitionsChanged':sorted(list(d['identity']) for d in s53['definitions'] if d not in s52['definitions']),
   's53WriterProfileCheck':{'canonical':sha(json.dumps(s53['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s53['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s53['schema']).items() if namespace['current_write_api_schema_profile'](s52['schema']).get(k)!=v}},
   's54Schema':s54['schema'],
   's54ChangedList':changed_objects(s53,s54),
   's54Modified':[key for key in changed_objects(s53,s54) if tuple(key) in s53['catalog'] and tuple(key) in s54['catalog']],
   's54Removed':[key for key in changed_objects(s53,s54) if tuple(key) not in s54['catalog']],
   's54WriterNamesAdded':[sorted(set(s54['names'])-set(s53['names'])),sorted(set(s53['names'])-set(s54['names'])),len(s54['names'])],
   's54WriterAclChanged':[list(k) for k in sorted(set(s54['acl'])|set(s53['acl'])) if s54['acl'].get(k)!=s53['acl'].get(k)],
   's54WriterDefinitionsChanged':sorted(list(d['identity']) for d in s54['definitions'] if d not in s53['definitions']),
   's54WriterProfileCheck':{'canonical':sha(json.dumps(s54['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s54['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s54['schema']).items() if namespace['current_write_api_schema_profile'](s53['schema']).get(k)!=v}},
   's55Schema':s55['schema'],
   's55ChangedList':changed_objects(s54,s55),
   's55Modified':[key for key in changed_objects(s54,s55) if tuple(key) in s54['catalog'] and tuple(key) in s55['catalog']],
   's55Removed':[key for key in changed_objects(s54,s55) if tuple(key) not in s55['catalog']],
   's55WriterNamesAdded':[sorted(set(s55['names'])-set(s54['names'])),sorted(set(s54['names'])-set(s55['names'])),len(s55['names'])],
   's55WriterAclChanged':[list(k) for k in sorted(set(s55['acl'])|set(s54['acl'])) if s55['acl'].get(k)!=s54['acl'].get(k)],
   's55WriterDefinitionsChanged':sorted(list(d['identity']) for d in s55['definitions'] if d not in s54['definitions']),
   's55WriterProfileCheck':{'canonical':sha(json.dumps(s55['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s55['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s55['schema']).items() if namespace['current_write_api_schema_profile'](s54['schema']).get(k)!=v}},
   's56Schema':s56['schema'],
   's56ChangedList':changed_objects(s55,s56),
   's56Modified':[key for key in changed_objects(s55,s56) if tuple(key) in s55['catalog'] and tuple(key) in s56['catalog']],
   's56Removed':[key for key in changed_objects(s55,s56) if tuple(key) not in s56['catalog']],
   's56WriterNamesAdded':[sorted(set(s56['names'])-set(s55['names'])),sorted(set(s55['names'])-set(s56['names'])),len(s56['names'])],
   's56WriterAclChanged':[list(k) for k in sorted(set(s56['acl'])|set(s55['acl'])) if s56['acl'].get(k)!=s55['acl'].get(k)],
   's56WriterDefinitionsChanged':sorted(list(d['identity']) for d in s56['definitions'] if d not in s55['definitions']),
   's56WriterProfileCheck':{'canonical':sha(json.dumps(s56['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s56['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s56['schema']).items() if namespace['current_write_api_schema_profile'](s55['schema']).get(k)!=v}},
   's57Schema':s57['schema'],
   's57ChangedList':changed_objects(s56,s57),
   's57Modified':[key for key in changed_objects(s56,s57) if tuple(key) in s56['catalog'] and tuple(key) in s57['catalog']],
   's57Removed':[key for key in changed_objects(s56,s57) if tuple(key) not in s57['catalog']],
   's57WriterNamesAdded':[sorted(set(s57['names'])-set(s56['names'])),sorted(set(s56['names'])-set(s57['names'])),len(s57['names'])],
   's57WriterAclChanged':[list(k) for k in sorted(set(s57['acl'])|set(s56['acl'])) if s57['acl'].get(k)!=s56['acl'].get(k)],
   's57WriterDefinitionsChanged':sorted(list(d['identity']) for d in s57['definitions'] if d not in s56['definitions']),
   's57WriterProfileCheck':{'canonical':sha(json.dumps(s57['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s57['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s57['schema']).items() if namespace['current_write_api_schema_profile'](s56['schema']).get(k)!=v}},
   's58Schema':s58['schema'],
   's58ChangedList':changed_objects(s57,s58),
   's58Modified':[key for key in changed_objects(s57,s58) if tuple(key) in s57['catalog'] and tuple(key) in s58['catalog']],
   's58Removed':[key for key in changed_objects(s57,s58) if tuple(key) not in s58['catalog']],
   's58WriterUnchanged':s58['names']==s57['names'] and s58['acl']==s57['acl'] and s58['definitions']==s57['definitions'],
   's58WriterProfileCheck':{'canonical':sha(json.dumps(s58['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s58['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s58['schema']).items() if namespace['current_write_api_schema_profile'](s57['schema']).get(k)!=v}},
   's59Schema':s59['schema'],
   's59ChangedList':changed_objects(s58,s59),
   's59Modified':[key for key in changed_objects(s58,s59) if tuple(key) in s58['catalog'] and tuple(key) in s59['catalog']],
   's59Removed':[key for key in changed_objects(s58,s59) if tuple(key) not in s59['catalog']],
   's59WriterUnchanged':s59['names']==s58['names'] and s59['acl']==s58['acl'] and s59['definitions']==s58['definitions'],
   's59WriterProfileCheck':{'canonical':sha(json.dumps(s59['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s59['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s59['schema']).items() if namespace['current_write_api_schema_profile'](s58['schema']).get(k)!=v}},
   's60Schema':s60['schema'],
   's60ChangedList':changed_objects(s59,s60),
   's60Modified':[key for key in changed_objects(s59,s60) if tuple(key) in s59['catalog'] and tuple(key) in s60['catalog']],
   's60Removed':[key for key in changed_objects(s59,s60) if tuple(key) not in s60['catalog']],
   's60WriterUnchanged':s60['names']==s59['names'] and s60['acl']==s59['acl'] and s60['definitions']==s59['definitions'],
   's60WriterProfileCheck':{'canonical':sha(json.dumps(s60['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s60['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s60['schema']).items() if namespace['current_write_api_schema_profile'](s59['schema']).get(k)!=v}},
   's61Schema':s61['schema'],
   's61ChangedList':changed_objects(s60,s61),
   's61Modified':[key for key in changed_objects(s60,s61) if tuple(key) in s60['catalog'] and tuple(key) in s61['catalog']],
   's61Removed':[key for key in changed_objects(s60,s61) if tuple(key) not in s61['catalog']],
   's61WriterUnchanged':s61['names']==s60['names'] and s61['acl']==s60['acl'] and s61['definitions']==s60['definitions'],
   's61WriterProfileCheck':{'canonical':sha(json.dumps(s61['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s61['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s61['schema']).items() if namespace['current_write_api_schema_profile'](s60['schema']).get(k)!=v}},
   's62Schema':s62['schema'],
   's62ChangedList':changed_objects(s61,s62),
   's62Modified':[key for key in changed_objects(s61,s62) if tuple(key) in s61['catalog'] and tuple(key) in s62['catalog']],
   's62Removed':[key for key in changed_objects(s61,s62) if tuple(key) not in s62['catalog']],
   's62WriterUnchanged':s62['names']==s61['names'] and s62['acl']==s61['acl'] and s62['definitions']==s61['definitions'],
   's62WriterProfileCheck':{'canonical':sha(json.dumps(s62['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s62['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s62['schema']).items() if namespace['current_write_api_schema_profile'](s61['schema']).get(k)!=v}},
   's63Schema':s63['schema'],
   's63ChangedList':changed_objects(s62,s63),
   's63Modified':[key for key in changed_objects(s62,s63) if tuple(key) in s62['catalog'] and tuple(key) in s63['catalog']],
   's63Removed':[key for key in changed_objects(s62,s63) if tuple(key) not in s63['catalog']],
   's63WriterUnchanged':s63['names']==s62['names'] and s63['acl']==s62['acl'] and s63['definitions']==s62['definitions'],
   's63WriterProfileCheck':{'canonical':sha(json.dumps(s63['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s63['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s63['schema']).items() if namespace['current_write_api_schema_profile'](s62['schema']).get(k)!=v}},
   's64Schema':s64['schema'],
   's64ChangedList':changed_objects(s63,s64),
   's64Modified':[key for key in changed_objects(s63,s64) if tuple(key) in s63['catalog'] and tuple(key) in s64['catalog']],
   's64Removed':[key for key in changed_objects(s63,s64) if tuple(key) not in s64['catalog']],
   's64WriterUnchanged':s64['names']==s63['names'] and s64['acl']==s63['acl'] and s64['definitions']==s63['definitions'],
   's64WriterProfileCheck':{'canonical':sha(json.dumps(s64['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s64['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s64['schema']).items() if namespace['current_write_api_schema_profile'](s63['schema']).get(k)!=v}},
   's65Schema':s65['schema'],
   's65ChangedList':changed_objects(s64,s65),
   's65Modified':[key for key in changed_objects(s64,s65) if tuple(key) in s64['catalog'] and tuple(key) in s65['catalog']],
   's65Removed':[key for key in changed_objects(s64,s65) if tuple(key) not in s65['catalog']],
   's65WriterUnchanged':s65['names']==s64['names'] and s65['acl']==s64['acl'] and s65['definitions']==s64['definitions'],
   's65WriterProfileCheck':{'canonical':sha(json.dumps(s65['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s65['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s65['schema']).items() if namespace['current_write_api_schema_profile'](s64['schema']).get(k)!=v}},
   's66Schema':s66['schema'],
   's66ChangedList':changed_objects(s65,s66),
   's66Modified':[key for key in changed_objects(s65,s66) if tuple(key) in s65['catalog'] and tuple(key) in s66['catalog']],
   's66Removed':[key for key in changed_objects(s65,s66) if tuple(key) not in s66['catalog']],
   's66WriterUnchanged':s66['names']==s65['names'] and s66['acl']==s65['acl'] and s66['definitions']==s65['definitions'],
   's66WriterProfileCheck':{'canonical':sha(json.dumps(s66['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s66['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s66['schema']).items() if namespace['current_write_api_schema_profile'](s65['schema']).get(k)!=v}},
   's67Schema':s67['schema'],
   's67ChangedList':changed_objects(s66,s67),
   's67Modified':[key for key in changed_objects(s66,s67) if tuple(key) in s66['catalog'] and tuple(key) in s67['catalog']],
   's67Removed':[key for key in changed_objects(s66,s67) if tuple(key) not in s67['catalog']],
   's67WriterUnchanged':s67['names']==s66['names'] and s67['acl']==s66['acl'] and s67['definitions']==s66['definitions'],
   's67WriterProfileCheck':{'canonical':sha(json.dumps(s67['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s67['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s67['schema']).items() if namespace['current_write_api_schema_profile'](s66['schema']).get(k)!=v}},
   's68Schema':s68['schema'],
   's68ChangedList':changed_objects(s67,s68),
   's68Modified':[key for key in changed_objects(s67,s68) if tuple(key) in s67['catalog'] and tuple(key) in s68['catalog']],
   's68Removed':[key for key in changed_objects(s67,s68) if tuple(key) not in s68['catalog']],
   's68WriterUnchanged':s68['names']==s67['names'] and s68['acl']==s67['acl'] and s68['definitions']==s67['definitions'],
   's68WriterProfileCheck':{'canonical':sha(json.dumps(s68['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s68['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s68['schema']).items() if namespace['current_write_api_schema_profile'](s67['schema']).get(k)!=v}},
   's69Schema':s69['schema'],
   's69ChangedList':changed_objects(s68,s69),
   's69Modified':[key for key in changed_objects(s68,s69) if tuple(key) in s68['catalog'] and tuple(key) in s69['catalog']],
   's69Removed':[key for key in changed_objects(s68,s69) if tuple(key) not in s69['catalog']],
   's69WriterNamesAdded':[sorted(set(s69['names'])-set(s68['names'])),sorted(set(s68['names'])-set(s69['names'])),len(s69['names'])],
   's69WriterAclChanged':[list(k) for k in sorted(set(s69['acl'])|set(s68['acl'])) if s69['acl'].get(k)!=s68['acl'].get(k)],
   's69WriterDefinitionsChanged':sorted(list(d['identity']) for d in s69['definitions'] if d not in s68['definitions']),
   's69WriterProfileCheck':{'canonical':sha(json.dumps(s69['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s69['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s69['schema']).items() if namespace['current_write_api_schema_profile'](s68['schema']).get(k)!=v}},
   's70Schema':s70['schema'],
   's70ChangedList':changed_objects(s69,s70),
   's70Modified':[key for key in changed_objects(s69,s70) if tuple(key) in s69['catalog'] and tuple(key) in s70['catalog']],
   's70Removed':[key for key in changed_objects(s69,s70) if tuple(key) not in s70['catalog']],
   's70WriterNamesAdded':[sorted(set(s70['names'])-set(s69['names'])),sorted(set(s69['names'])-set(s70['names'])),len(s70['names'])],
   's70WriterAclChanged':[list(k) for k in sorted(set(s70['acl'])|set(s69['acl'])) if s70['acl'].get(k)!=s69['acl'].get(k)],
   's70WriterDefinitionsChanged':sorted(list(d['identity']) for d in s70['definitions'] if d not in s69['definitions']),
   's70WriterProfileCheck':{'canonical':sha(json.dumps(s70['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s70['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s70['schema']).items() if namespace['current_write_api_schema_profile'](s69['schema']).get(k)!=v}},
   's71Schema':s71['schema'],
   's71ChangedList':changed_objects(s70,s71),
   's71Modified':[key for key in changed_objects(s70,s71) if tuple(key) in s70['catalog'] and tuple(key) in s71['catalog']],
   's71Removed':[key for key in changed_objects(s70,s71) if tuple(key) not in s71['catalog']],
   's71WriterNamesAdded':[sorted(set(s71['names'])-set(s70['names'])),sorted(set(s70['names'])-set(s71['names'])),len(s71['names'])],
   's71WriterAclChanged':[list(k) for k in sorted(set(s71['acl'])|set(s70['acl'])) if s71['acl'].get(k)!=s70['acl'].get(k)],
   's71WriterDefinitionsChanged':sorted(list(d['identity']) for d in s71['definitions'] if d not in s70['definitions']),
   's71WriterProfileCheck':{'canonical':sha(json.dumps(s71['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s71['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s71['schema']).items() if namespace['current_write_api_schema_profile'](s70['schema']).get(k)!=v}},
   's72Schema':s72['schema'],
   's72ChangedList':changed_objects(s71,s72),
   's72Modified':[key for key in changed_objects(s71,s72) if tuple(key) in s71['catalog'] and tuple(key) in s72['catalog']],
   's72Removed':[key for key in changed_objects(s71,s72) if tuple(key) not in s72['catalog']],
   's72WriterNamesAdded':[sorted(set(s72['names'])-set(s71['names'])),sorted(set(s71['names'])-set(s72['names'])),len(s72['names'])],
   's72WriterAclChanged':[list(k) for k in sorted(set(s72['acl'])|set(s71['acl'])) if s72['acl'].get(k)!=s71['acl'].get(k)],
   's72WriterDefinitionsChanged':sorted(list(d['identity']) for d in s72['definitions'] if d not in s71['definitions']),
   's72WriterProfileCheck':{'canonical':sha(json.dumps(s72['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s72['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s72['schema']).items() if namespace['current_write_api_schema_profile'](s71['schema']).get(k)!=v}},
   's73Schema':s73['schema'],
   's73ChangedList':changed_objects(s72,s73),
   's73Modified':[key for key in changed_objects(s72,s73) if tuple(key) in s72['catalog'] and tuple(key) in s73['catalog']],
   's73Removed':[key for key in changed_objects(s72,s73) if tuple(key) not in s73['catalog']],
   's73WriterUnchanged':s73['names']==s72['names'] and s73['acl']==s72['acl'] and s73['definitions']==s72['definitions'],
   's73WriterProfileCheck':{'canonical':sha(json.dumps(s73['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s73['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s73['schema']).items() if namespace['current_write_api_schema_profile'](s72['schema']).get(k)!=v}},
   's74Schema':s74['schema'],
   's74ChangedList':changed_objects(s73,s74),
   's74Modified':[key for key in changed_objects(s73,s74) if tuple(key) in s73['catalog'] and tuple(key) in s74['catalog']],
   's74Removed':[key for key in changed_objects(s73,s74) if tuple(key) not in s74['catalog']],
   's74WriterUnchanged':s74['names']==s73['names'] and s74['acl']==s73['acl'] and s74['definitions']==s73['definitions'],
   's74WriterProfileCheck':{'canonical':sha(json.dumps(s74['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s74['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s74['schema']).items() if namespace['current_write_api_schema_profile'](s73['schema']).get(k)!=v}},
   's75Schema':s75['schema'],
   's75ChangedList':changed_objects(s74,s75),
   's75Modified':[key for key in changed_objects(s74,s75) if tuple(key) in s74['catalog'] and tuple(key) in s75['catalog']],
   's75Removed':[key for key in changed_objects(s74,s75) if tuple(key) not in s75['catalog']],
   's75WriterUnchanged':s75['names']==s74['names'] and s75['acl']==s74['acl'] and s75['definitions']==s74['definitions'],
   's75WriterProfileCheck':{'canonical':sha(json.dumps(s75['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s75['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s75['schema']).items() if namespace['current_write_api_schema_profile'](s74['schema']).get(k)!=v}},
   's76Schema':s76['schema'],
   's76ChangedList':changed_objects(s75,s76),
   's76Modified':[key for key in changed_objects(s75,s76) if tuple(key) in s75['catalog'] and tuple(key) in s76['catalog']],
   's76Removed':[key for key in changed_objects(s75,s76) if tuple(key) not in s76['catalog']],
   's76WriterNamesAdded':[sorted(set(s76['names'])-set(s75['names'])),sorted(set(s75['names'])-set(s76['names'])),len(s76['names'])],
   's76WriterAclChanged':[list(k) for k in sorted(set(s76['acl'])|set(s75['acl'])) if s76['acl'].get(k)!=s75['acl'].get(k)],
   's76WriterDefinitionsChanged':sorted(list(d['identity']) for d in s76['definitions'] if d not in s75['definitions']),
   's76WriterProfileCheck':{'canonical':sha(json.dumps(s76['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s76['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s76['schema']).items() if namespace['current_write_api_schema_profile'](s75['schema']).get(k)!=v}},
   's77Schema':s77['schema'],
   's77ChangedList':changed_objects(s76,s77),
   's77Modified':[key for key in changed_objects(s76,s77) if tuple(key) in s76['catalog'] and tuple(key) in s77['catalog']],
   's77Removed':[key for key in changed_objects(s76,s77) if tuple(key) not in s77['catalog']],
   's77WriterUnchanged':s77['names']==s76['names'] and s77['acl']==s76['acl'] and s77['definitions']==s76['definitions'],
   's77WriterProfileCheck':{'canonical':sha(json.dumps(s77['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s77['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s77['schema']).items() if namespace['current_write_api_schema_profile'](s76['schema']).get(k)!=v}},
   's78Schema':s78['schema'],
   's78ChangedList':changed_objects(s77,s78),
   's78Modified':[key for key in changed_objects(s77,s78) if tuple(key) in s77['catalog'] and tuple(key) in s78['catalog']],
   's78Removed':[key for key in changed_objects(s77,s78) if tuple(key) not in s78['catalog']],
   's78WriterUnchanged':s78['names']==s77['names'] and s78['acl']==s77['acl'] and s78['definitions']==s77['definitions'],
   's78WriterProfileCheck':{'canonical':sha(json.dumps(s78['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s78['schema'])['canonical_definitions_sha256'],
     'delta':{k:v for k,v in namespace['current_write_api_schema_profile'](s78['schema']).items() if namespace['current_write_api_schema_profile'](s77['schema']).get(k)!=v}},
   's27Schema':s27['schema'],
   's27ChangedList':changed_objects(s26,s27),
   's27Modified':[key for key in changed_objects(s26,s27) if tuple(key) in s26['catalog']],
   's27WriterUnchanged':all(s26[k]==s27[k] for k in ('definitions','names','acl')) and len(s27['names'])==259,
   's27ProfileUnchanged':namespace['current_write_api_schema_profile'](s26['schema'])==namespace['current_write_api_schema_profile'](s27['schema']),
   's26Schema':s26['schema'],
   's26ChangedList':changed_objects(s25,s26),
   's26Modified':[key for key in changed_objects(s25,s26) if tuple(key) in s25['catalog']],
   's26WriterUnchanged':all(s25[k]==s26[k] for k in ('definitions','names','acl')) and len(s26['names'])==259,
   's26ProfileUnchanged':namespace['current_write_api_schema_profile'](s25['schema'])==namespace['current_write_api_schema_profile'](s26['schema']),
   's25Schema':s25['schema'],
   's25ChangedList':changed_objects(s24,s25),
   's25Existing':all(tuple(key) in s24['catalog'] and tuple(key) in s25['catalog'] for key in changed_objects(s24,s25)),
   's25WriterUnchanged':all(s24[k]==s25[k] for k in ('definitions','names','acl')) and len(s25['names'])==259,
   's25ProfileUnchanged':namespace['current_write_api_schema_profile'](s24['schema'])==namespace['current_write_api_schema_profile'](s25['schema']),
   's24Schema':s24['schema'],
   's24ChangedList':changed_objects(s23,s24),
   's24Existing':all(tuple(key) in s23['catalog'] and tuple(key) in s24['catalog'] for key in changed_objects(s23,s24)),
   's24WriterUnchanged':all(s23[k]==s24[k] for k in ('definitions','names','acl')) and len(s24['names'])==259,
   's24ProfileUnchanged':namespace['current_write_api_schema_profile'](s23['schema'])==namespace['current_write_api_schema_profile'](s24['schema']),
   's23Schema':s23['schema'],
   's23ChangedList':changed_objects(s22,s23),
   's23Existing':all(tuple(key) in s22['catalog'] and tuple(key) in s23['catalog'] for key in changed_objects(s22,s23)),
   's23WriterUnchanged':all(s22[k]==s23[k] for k in ('definitions','names','acl')) and len(s23['names'])==259,
   's23ProfileUnchanged':namespace['current_write_api_schema_profile'](s22['schema'])==namespace['current_write_api_schema_profile'](s23['schema']),
   's22Schema':s22['schema'],
   's22ChangedList':changed_objects(s21,s22),
   's22Existing':all(tuple(key) in s21['catalog'] and tuple(key) in s22['catalog'] for key in changed_objects(s21,s22)),
   's22WriterUnchanged':all(s21[k]==s22[k] for k in ('definitions','names','acl')) and len(s22['names'])==259,
   's22ProfileUnchanged':namespace['current_write_api_schema_profile'](s21['schema'])==namespace['current_write_api_schema_profile'](s22['schema']),
   's21WriterProfile':namespace['current_write_api_schema_profile'](s21['schema'])==namespace['current_write_api_schema_profile'](successor['schema']),
   's21Schema':s21['schema'],'s21ChangedCount':len(changed_objects(s20,s21)),
   's21ChangedListSha256':sha(json.dumps(changed_objects(s20,s21),separators=(',',':'))),
   's21ModifiedExistingCount':len([key for key in changed_objects(s20,s21) if tuple(key) in s20['catalog']]),
   's21ChangedList':changed_objects(s20,s21),
   's21ChangedKinds':sorted({key[1] for key in changed_objects(s20,s21)}),
   's21WriterNamesAndAclUnchanged':s21['names']==s20['names'] and s21['acl']==s20['acl'],
   's21OnlySelectorBodyChanged':s21['definitions']==[
     {**d,'body_sha256':'82b1477014b1a01c476f132f44765d611b15bf616c0ea1f0dec304c9857616d2'}
     if list(d['identity'])==['gridex_ediel_technical_ack','FUNCTION','select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)']
     else d for d in s20['definitions']],
   's21ContrlUnchanged':all(s21['catalog'][key]==s20['catalog'][key] for key in (contrl,contrl_acl)),
   's21WriterNamesAdded':sorted(s21['names']-s20['names']),'s21WriterNamesRemoved':sorted(s20['names']-s21['names']),
   's21WriterDefinitionsChanged':sorted(d['identity'] for d in s21['definitions'] if d not in s20['definitions'] and d['identity'] in [x['identity'] for x in s20['definitions']]),
   's21WriterProfileCheck':{'count':len(s21['names'])==namespace['current_write_api_schema_profile'](s21['schema'])['function_count'],
     'canonical':sha(json.dumps(s21['definitions'],sort_keys=True,separators=(',',':')))==namespace['current_write_api_schema_profile'](s21['schema'])['canonical_definitions_sha256'],
     'profile':namespace['current_write_api_schema_profile'](s21['schema'])},
   'baselineRowsPins':sorted({namespace['current_write_api_schema_profile'](x)['baseline_observed_rows_sha256'] for x in spec['reviewed_schema_hashes']}),
   '949InWriter':any('gridex_ack_authority.read_outbound_originals_v1' in x['names'] for x in results),'beforeCatalogPin':spec['before_catalog_sha256']}))
`
  const result = JSON.parse(execFileSync('python3', ['-c', python], {
    input: JSON.stringify([readPr1266SchemaCapture(), contrlFixtureSchema]), encoding: 'utf8', timeout: 150_000,
  }))
  expect(result).toEqual({
    schemaPins: [previousWriterSchema, billnegSchema, capturedInvoiceSchema, capturedCustomerSyncSchema, capturedArchiveReadSchema, capturedClassificationReadSchema, capturedFindingsSchema, capturedMatchedE66Schema, capturedMixedE66RepliesSchema, capturedSessionAckSchema, capturedAc0048c2Schema, capturedRoleProfileSchema, capturedT3017RestoreSchema, capturedFollowupSchema, capturedRcFollowupSchema, capturedP9GrantRevocationSchema, capturedP11LegacyTablesSchema, capturedP11OnP9Schema, capturedRetentionPurgeC30Schema, capturedRetentionPurgeSchema, capturedAudit19UnregSchema, capturedP4AuditSchema, capturedPortalRetentionSchema, capturedRetentionFiscalYearSchema, capturedSysActorSchema, capturedTestWipeSchema, capturedTerm0105Schema, capturedSchemaBatchSchema, capturedCreditSchema, capturedBatch1319Schema, capturedS1BatchSchema, capturedS2TrainSchema, capturedS3PreCorrectionSchema, capturedS3PreGuardSchema, capturedS3PreAckSchema, capturedS3TrainSchema, capturedS4TrainSchema, capturedS4RestSchema, capturedS4ProtSchema, capturedS8RestSchema, capturedS8WithdrawalSchema, capturedS8SplitScopeSchema, capturedReleaseReceiptSchema, capturedCrlProposalSchema, capturedHeldE66SweepAlarmSchema, capturedRevokeTruncateSchema, capturedEdi07CrlAdminSchema, capturedAvtalslankPreparationSchema, capturedTerminationFirstNoticeSchema, capturedWorkspaceSchema, capturedNoticeCalendarSchema, capturedInitialInviteSchema, capturedDb176Schema, capturedAckValiditySchema, capturedK06Schema, capturedDirectionCoverageSchema, capturedWatchSupplySchema, capturedMixedWatchSchema, capturedE66SeparateSchema, capturedApprovalSchema, capturedAgtScopeSchema, capturedE73MonthSchema, capturedBindingSchema, capturedR15Schema, capturedNoticePrecisionSchema, capturedE33SettlementSchema, capturedT26G03Schema, capturedConvergenceSchema, capturedTerminationNoticeReceivedSchema, capturedNoticeReceivedGuardSchema, capturedValueConstraintsSchema, capturedCombinedDeliverySchema, captured51156461620Schema, captured51200425407Schema, captured51223054102Schema, captured51225262559Schema, captured51534254639Schema, captured51547749540Schema, captured51556392815Schema, captured51578143885Schema, captured51586895434Schema, captured51625818591Schema, captured51641968002Schema, captured51671183104Schema, captured51641992666Schema, captured51672469814Schema, captured51711458254Schema, captured51717850457Schema, captured51791206983Schema, captured51807160921Schema, captured52036754023Schema, captured52077850103Schema, captured52190356851Schema, captured52201621635Schema, captured52358759823Schema, captured52636457940Schema, captured52643390486Schema, captured52795150073Schema, captured52837121660Schema, captured52844561775Schema, captured52938920582Schema, captured52965694655Schema, captured53028084590Schema, captured53133552161Schema, captured53154401389Schema, captured53161064758Schema, captured53163329879Schema, captured53193914779Schema, captured53202728371Schema, captured53235856522Schema, captured53284552419Schema, captured53311393784Schema],
    oldSchema: 'bf4370087bed7d9ed8ff754a9c3468443b60d05442f7f9b85d42dc77a0f5538b',
    post949Schema,
    historicalSchema: currentSchema,
    currentSchema: db01ContrlSchemaSha256,
    previousWriterSchema,
    billnegSchema,
    invoiceSchema: capturedInvoiceSchema,
    successorSchema: capturedAc0048c2Schema,
    archiveReadChanged: [
      ['gridex_ediel_retention', 'POLICY', 'classification_copy_revocations classification_revocations_owner_read'],
      ['gridex_ediel_retention', 'POLICY', 'finance_class_catalog finance_owner_read'],
      ['gridex_ediel_retention', 'POLICY', 'finance_tombstones finance_owner_read'],
      ['gridex_ediel_retention', 'POLICY', 'invoice_file_catalog invoice_file_owner_read'],
      ['gridex_ediel_retention', 'POLICY', 'invoice_file_sources invoice_file_owner_read'],
      ['gridex_ediel_retention', 'POLICY', 'invoice_file_tombstones invoice_file_owner_read'],
    ],
    archiveReadWriterDefinitionsUnchanged: true,
    archiveReadWriterAclsUnchanged: true,
    classificationReadSchema: capturedClassificationReadSchema,
    findingsObjectCount: 126,
    findingsObjectListSha256: '7badd08eaf12d5f98056c190501094fab0fd5dcf71e38bfd7d85b503c47d6932',
    findingsWriterDefinitionsUnchanged: true,
    findingsWriterAclsUnchanged: true,
    findingsContrlUnchanged: true,
    matchedE66Changed: [
      ['gridex_e66_intake', 'FUNCTION', 'has_retained_e66_primary_v1(gridex_e66_metering_stage.jobs, integer, public.metering_values, public.normalized_metering_values)'],
      ['gridex_utilts_binding', 'FUNCTION', 'e66_protected_request_coverage_v1(uuid, uuid, text, tstzrange)'],
    ],
    matchedE66WriterUnchanged: true,
    mixedE66RepliesChanged: [
      ['gridex_e66_intake', 'ACL', 'FUNCTION mixed_e50_functional_member_v1(p_facts jsonb, p_transaction_id text, p_transaction_index integer)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION mixed_grid_area_reply_basis_v1(w gridex_e66_intake.work, p_actor uuid)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION step_mixed_grid_area_reply_v1(p_company uuid, p_environment text, p_mailbox uuid, p_actor uuid, p_action text, p_source uuid, p_ide text, p_lease uuid, p_draft jsonb)'],
      ['gridex_e66_intake', 'CONSTRAINT', 'mixed_grid_area_replies mixed_grid_area_replies_pkey'],
      ['gridex_e66_intake', 'CONSTRAINT', 'mixed_grid_area_replies mixed_grid_area_replies_response_id_key'],
      ['gridex_e66_intake', 'FK CONSTRAINT', 'mixed_grid_area_replies mixed_grid_area_replies_response_id_fkey'],
      ['gridex_e66_intake', 'FK CONSTRAINT', 'mixed_grid_area_replies mixed_grid_area_replies_source_id_fkey'],
      ['gridex_e66_intake', 'FUNCTION', 'due_mixed_worker_members_v1(gridex_e66_intake.work, uuid, timestamp with time zone)'],
      ['gridex_e66_intake', 'FUNCTION', 'mixed_e50_candidates_v1(gridex_e66_intake.work, uuid)'],
      ['gridex_e66_intake', 'FUNCTION', 'mixed_e50_functional_member_v1(jsonb, text, integer)'],
      ['gridex_e66_intake', 'FUNCTION', 'mixed_grid_area_reply_basis_v1(gridex_e66_intake.work, uuid)'],
      ['gridex_e66_intake', 'FUNCTION', 'step_mixed_grid_area_reply_v1(uuid, text, uuid, uuid, text, uuid, text, uuid, jsonb)'],
      ['gridex_e66_intake', 'ROW SECURITY', 'mixed_grid_area_replies'],
      ['gridex_e66_intake', 'TABLE', 'mixed_grid_area_replies'],
      ['public', 'FUNCTION', 'gridex_finalize_utilts_transaction_ack_v1(uuid, text, uuid, text, text, uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_step_mixed_e66_worker_v1(uuid, text, uuid, uuid, text, uuid, text, uuid, uuid, jsonb)'],
    ],
    mixedE66RepliesWriterUnchanged: true,
    mixedE66RepliesContrlUnchanged: true,
    sessionAckChanged: [
      ['gridex_ediel_ack_guide', 'FUNCTION', 'bind_source_before_registered_scope_v1(public.ediel_messages, text, jsonb)'],
      ['public', 'FUNCTION', 'gridex_finalize_utilts_transaction_ack_v1(uuid, text, uuid, text, text, uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_read_facility_request_diagnostics_v1(uuid[])'],
    ],
    sessionAckWriterUnchanged: true,
    sessionAckContrlUnchanged: true,
    // Genuine CI capture 549c77d5 for ac0048c2 versus the lagging local f38815 schema:
    // every object maps to a reviewed migration in 441366e5..1eff27fd2 (PR #1283).
    ac0048c2Changed: [
      ['-', 'SCHEMA', 'gridex_switch_activation_sweep'],
      ['gridex_ack_authority', 'FUNCTION', 'apply_before_committed_replay_v1(uuid, text, uuid, uuid, uuid)'],
      ['gridex_billing_source', 'FUNCTION', 'gridex_set_metering_billing_gate_before_source_v2(uuid, uuid, uuid, jsonb)'],
      ['gridex_ediel_common_header', 'FUNCTION', 'capture_source()'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION classify_utilts_missing_bgm_v1(raw text)'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION create_utilts_missing_bgm_v1(c uuid, env text, actor uuid, mail_id uuid, parse_id uuid, expected_raw text, expected_hash text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'create_utilts_missing_bgm_v1(uuid, text, uuid, uuid, uuid, text, text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'is_bound_v1(public.ediel_messages, boolean)'],
      ['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)'],
      ['gridex_ediel_retention', 'INDEX', 'record_tombstones_company_customer_created_idx'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION release_transient_refusal_v1(p_input jsonb)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION schedule_transient_refusal_v1(p_attempt_id uuid, p_message_id uuid)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION transient_refusal_due_v1(p_observed timestamp with time zone, p_retry integer)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION transient_refusal_immutable_v1()'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION transient_refusal_mutate_v1(p_input jsonb)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION transient_refusal_outbox_fence_v1()'],
      ['gridex_ediel_transport', 'CONSTRAINT', 'transient_refusals_v1 transient_refusals_v1_message_id_retry_number_key'],
      ['gridex_ediel_transport', 'CONSTRAINT', 'transient_refusals_v1 transient_refusals_v1_pkey'],
      ['gridex_ediel_transport', 'FK CONSTRAINT', 'transient_refusals_v1 transient_refusals_v1_attempt_id_fkey'],
      ['gridex_ediel_transport', 'FK CONSTRAINT', 'transient_refusals_v1 transient_refusals_v1_company_id_fkey'],
      ['gridex_ediel_transport', 'FK CONSTRAINT', 'transient_refusals_v1 transient_refusals_v1_message_id_fkey'],
      ['gridex_ediel_transport', 'FK CONSTRAINT', 'transient_refusals_v1 transient_refusals_v1_outbox_id_fkey'],
      ['gridex_ediel_transport', 'FUNCTION', 'mutate_v1(jsonb)'],
      ['gridex_ediel_transport', 'FUNCTION', 'release_transient_refusal_v1(jsonb)'],
      ['gridex_ediel_transport', 'FUNCTION', 'schedule_transient_refusal_v1(uuid, uuid)'],
      ['gridex_ediel_transport', 'FUNCTION', 'transient_refusal_due_v1(timestamp with time zone, integer)'],
      ['gridex_ediel_transport', 'FUNCTION', 'transient_refusal_immutable_v1()'],
      ['gridex_ediel_transport', 'FUNCTION', 'transient_refusal_mutate_v1(jsonb)'],
      ['gridex_ediel_transport', 'FUNCTION', 'transient_refusal_outbox_fence_v1()'],
      ['gridex_ediel_transport', 'INDEX', 'transient_refusals_v1_outbox_open_idx'],
      ['gridex_ediel_transport', 'ROW SECURITY', 'transient_refusals_v1'],
      ['gridex_ediel_transport', 'TABLE', 'transient_refusals_v1'],
      ['gridex_ediel_transport', 'TRIGGER', 'transient_refusals_v1 transient_refusal_immutable'],
      ['gridex_private', 'ACL', 'FUNCTION portal_site_monthly_consumption_v1(p_company_id uuid, p_customer_ids uuid[], p_from_month date, p_to_month date)'],
      ['gridex_private', 'FUNCTION', 'portal_site_monthly_consumption_v1(uuid, uuid[], date, date)'],
      ['gridex_switch_activation_sweep', 'ACL', 'FUNCTION hold_v1(p_request_id uuid, p_company_id uuid, p_kind text, p_reason text, p_fingerprint text, p_until timestamp with time zone)'],
      ['gridex_switch_activation_sweep', 'CONSTRAINT', 'holds holds_pkey'],
      ['gridex_switch_activation_sweep', 'FK CONSTRAINT', 'holds holds_request_id_fkey'],
      ['gridex_switch_activation_sweep', 'FUNCTION', 'hold_v1(uuid, uuid, text, text, text, timestamp with time zone)'],
      ['gridex_switch_activation_sweep', 'INDEX', 'holds_company_idx'],
      ['gridex_switch_activation_sweep', 'TABLE', 'holds'],
      ['gridex_utilts_binding', 'FUNCTION', 'persist_series_v2(uuid, text, uuid, text, jsonb)'],
      ['public', 'ACL', 'COLUMN customer_addresses.city'],
      ['public', 'ACL', 'COLUMN customer_addresses.company_id'],
      ['public', 'ACL', 'COLUMN customer_addresses.country'],
      ['public', 'ACL', 'COLUMN customer_addresses.created_at'],
      ['public', 'ACL', 'COLUMN customer_addresses.customer_id'],
      ['public', 'ACL', 'COLUMN customer_addresses.id'],
      ['public', 'ACL', 'COLUMN customer_addresses.is_active'],
      ['public', 'ACL', 'COLUMN customer_addresses.postal_code'],
      ['public', 'ACL', 'COLUMN customer_addresses.street_1'],
      ['public', 'ACL', 'COLUMN customer_addresses.street_2'],
      ['public', 'ACL', 'COLUMN customer_addresses.type'],
      ['public', 'ACL', 'FUNCTION ediel_create_utilts_syntax_negative_v1(p_company_id uuid, p_environment text, p_actor_user_id uuid, p_inbound_email_message_id uuid, p_parse_result_id uuid, p_expected_raw_payload text, p_expected_payload_hash text)'],
      ['public', 'ACL', 'FUNCTION gridex_apply_negative_ack_to_latest_send_v1(p_company_id uuid, p_outbound_request_id uuid, p_outbound_message_id uuid, p_status text, p_allowed_statuses text[], p_response_payload jsonb, p_failure_reason text, p_failed_at timestamp with time zone)'],
      ['public', 'ACL', 'FUNCTION gridex_apply_positive_ack_to_latest_send_v1(p_company_id uuid, p_outbound_request_id uuid, p_outbound_message_id uuid, p_status text, p_response_payload jsonb, p_acknowledged_at timestamp with time zone)'],
      ['public', 'ACL', 'FUNCTION gridex_claim_invoice_provider_events_for_operator_v1(p_company_id uuid, p_limit integer, p_processing_token uuid, p_max_age_days integer)'],
      ['public', 'ACL', 'FUNCTION gridex_get_fresh_partner_address_resolution_v1(p_company_id uuid, p_client_id uuid, p_ttl_hours numeric, p_address_evidence jsonb, p_input_snapshot jsonb, p_resolver_version text)'],
      ['public', 'ACL', 'FUNCTION gridex_get_user_roles(p_user_id uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_issue_nordfin_invoice_numbers_v1(p_company_id uuid, p_environment text, p_export_item_ids uuid[], p_actor_user_id uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_mark_customer_notifications_read_v1(p_company_id uuid, p_customer_id uuid, p_api_client_id uuid, p_idempotency_record_id uuid, p_notification_ids uuid[], p_references text[])'],
      ['public', 'ACL', 'FUNCTION gridex_mirror_invoice_provider_portal_status(p_company_id uuid, p_export_item_id uuid, p_provider_event_id text, p_row jsonb)'],
      ['public', 'ACL', 'FUNCTION gridex_purge_expired_energy_lookup_cache_v1(p_limit integer)'],
      ['public', 'ACL', 'FUNCTION gridex_record_profile_update_receipt_v1(p_company_id uuid, p_api_client_id uuid, p_customer_id uuid, p_idempotency_key text, p_site_id uuid, p_payload jsonb, p_result jsonb, p_needs_review boolean)'],
      ['public', 'ACL', 'FUNCTION gridex_record_website_customer_event_v1(p_command jsonb)'],
      ['public', 'ACL', 'FUNCTION gridex_reserve_customer_support_attachment_v1(p_company_id uuid, p_customer_id uuid, p_case_id uuid, p_api_client_id uuid, p_public_reference text, p_file_name text, p_declared_mime_type text, p_byte_size integer, p_sha256 text, p_storage_path text)'],
      ['public', 'ACL', 'FUNCTION gridex_spot_price_intervals_at_v1(p_sources text[], p_price_area text, p_at timestamp with time zone)'],
      ['public', 'ACL', 'FUNCTION gridex_staff_customer_search_light_v1(p_company_id uuid, p_query text, p_page integer, p_page_size integer, p_status text, p_customer_type text)'],
      ['public', 'ACL', 'FUNCTION gridex_staff_customer_visible_addresses_v1(p_company_id uuid, p_customer_id uuid, p_limit integer)'],
      ['public', 'ACL', 'FUNCTION gridex_submit_portal_move_out_v1(p_company_id uuid, p_customer_id uuid, p_user_id uuid, p_session_id uuid, p_attempt_id uuid, p_site_id uuid, p_contract_id uuid, p_requested_move_out_date date, p_reason text)'],
      ['public', 'ACL', 'FUNCTION gridex_terminalize_exhausted_customer_operation_jobs(p_limit integer)'],
      ['public', 'ACL', 'TABLE ediel_agt_readiness'],
      ['public', 'ACL', 'TABLE ediel_test_run_locks'],
      ['public', 'ACL', 'TABLE ediel_unlinked_test_messages'],
      ['public', 'COMMENT', 'FUNCTION gridex_get_user_roles(p_user_id uuid)'],
      ['public', 'COMMENT', 'FUNCTION gridex_reserve_customer_support_attachment_v1(p_company_id uuid, p_customer_id uuid, p_case_id uuid, p_api_client_id uuid, p_public_reference text, p_file_name text, p_declared_mime_type text, p_byte_size integer, p_sha256 text, p_storage_path text)'],
      ['public', 'COMMENT', 'TABLE integration_api_rate_limit_buckets'],
      ['public', 'CONSTRAINT', 'ediel_agt_readiness ediel_agt_readiness_company_id_actor_role_message_family_key'],
      ['public', 'CONSTRAINT', 'ediel_agt_readiness ediel_agt_readiness_pkey'],
      ['public', 'CONSTRAINT', 'ediel_test_run_locks ediel_test_run_locks_pkey'],
      ['public', 'CONSTRAINT', 'ediel_unlinked_test_messages ediel_unlinked_test_messages_pkey'],
      ['public', 'FK CONSTRAINT', 'ediel_agt_readiness ediel_agt_readiness_company_fkey'],
      ['public', 'FK CONSTRAINT', 'ediel_test_run_locks ediel_test_run_locks_company_fkey'],
      ['public', 'FK CONSTRAINT', 'webhook_subscriptions webhook_subscriptions_api_client_id_fkey'],
      ['public', 'FK CONSTRAINT', 'webhook_subscriptions webhook_subscriptions_company_api_client_fkey'],
      ['public', 'FUNCTION', 'ediel_create_utilts_syntax_negative_v1(uuid, text, uuid, uuid, uuid, text, text)'],
      ['public', 'FUNCTION', 'ediel_finance_copy_retention_basis_v1(uuid, uuid, text, text)'],
      ['public', 'FUNCTION', 'ediel_invoice_file_retention_basis_v1(uuid, uuid, text, uuid)'],
      ['public', 'FUNCTION', 'ediel_read_invoice_file_source_v1(uuid, uuid, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_apply_negative_ack_to_latest_send_v1(uuid, uuid, uuid, text, text[], jsonb, text, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_apply_positive_ack_to_latest_send_v1(uuid, uuid, uuid, text, jsonb, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_approve_invoice_export_item_v1(uuid, uuid, uuid, jsonb, text)'],
      ['public', 'FUNCTION', 'gridex_claim_customer_operation_jobs(text, integer)'],
      ['public', 'FUNCTION', 'gridex_claim_invoice_provider_events(uuid, text[], integer, uuid, integer)'],
      ['public', 'FUNCTION', 'gridex_claim_invoice_provider_events_for_operator_v1(uuid, integer, uuid, integer)'],
      ['public', 'FUNCTION', 'gridex_create_partner_contract_v1(uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_ensure_internal_contract_publication(uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_get_fresh_partner_address_resolution_v1(uuid, uuid, numeric, jsonb, jsonb, text)'],
      ['public', 'FUNCTION', 'gridex_get_user_roles(uuid)'],
      ['public', 'FUNCTION', 'gridex_issue_nordfin_invoice_numbers_v1(uuid, text, uuid[], uuid)'],
      ['public', 'FUNCTION', 'gridex_mark_customer_notifications_read_v1(uuid, uuid, uuid, uuid, uuid[], text[])'],
      ['public', 'FUNCTION', 'gridex_mirror_invoice_provider_portal_status(uuid, uuid, text, jsonb)'],
      ['public', 'FUNCTION', 'gridex_note_ediel_outbox_batch_v1(jsonb)'],
      ['public', 'FUNCTION', 'gridex_portal_consumption_page_v1(uuid, uuid[], date, date)'],
      ['public', 'FUNCTION', 'gridex_process_ready_supplier_switch_activations(uuid, integer)'],
      ['public', 'FUNCTION', 'gridex_publish_contract_channel(uuid, uuid, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_purge_expired_energy_lookup_cache_v1(integer)'],
      ['public', 'FUNCTION', 'gridex_record_profile_update_receipt_v1(uuid, uuid, uuid, text, uuid, jsonb, jsonb, boolean)'],
      ['public', 'FUNCTION', 'gridex_record_website_customer_event_v1(jsonb)'],
      ['public', 'FUNCTION', 'gridex_reserve_customer_support_attachment_v1(uuid, uuid, uuid, uuid, text, text, text, integer, text, text)'],
      ['public', 'FUNCTION', 'gridex_run_launch_retention_cleanup(boolean)'],
      ['public', 'FUNCTION', 'gridex_set_metering_billing_gate(uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_spot_price_intervals_at_v1(text[], text, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_staff_customer_search_light_v1(uuid, text, integer, integer, text, text)'],
      ['public', 'FUNCTION', 'gridex_staff_customer_visible_addresses_v1(uuid, uuid, integer)'],
      ['public', 'FUNCTION', 'gridex_staff_role_profile_v1(text)'],
      ['public', 'FUNCTION', 'gridex_submit_customer_move_out_v1(jsonb)'],
      ['public', 'FUNCTION', 'gridex_submit_portal_move_out_v1(uuid, uuid, uuid, uuid, uuid, uuid, uuid, date, text)'],
      ['public', 'FUNCTION', 'gridex_terminalize_exhausted_customer_operation_jobs(integer)'],
      ['public', 'FUNCTION', 'integration_api_rate_limit_check(uuid, text, integer, integer)'],
      ['public', 'FUNCTION', 'portal_customer_events_page_v1(uuid, uuid, timestamp with time zone, integer, uuid, integer)'],
      ['public', 'INDEX', 'communication_logs_application_id_expr_idx'],
      ['public', 'INDEX', 'customer_case_events_support_message_quota_idx'],
      ['public', 'INDEX', 'customer_cases_support_page_idx'],
      ['public', 'INDEX', 'customer_legal_acceptances_exact_evidence_nn_uidx'],
      ['public', 'INDEX', 'customer_operation_jobs_application_continuation_payload_idx'],
      ['public', 'INDEX', 'customer_operation_jobs_priority_claim_idx'],
      ['public', 'INDEX', 'customer_portal_completions_profile_update_idempotency_uidx'],
      ['public', 'INDEX', 'domain_events_public_event_id_uidx'],
      ['public', 'INDEX', 'ediel_certificate_directory_cache_miss_scope_idx'],
      ['public', 'INDEX', 'ediel_test_run_locks_one_active_agt_uidx'],
      ['public', 'INDEX', 'ediel_unlinked_test_messages_open_idx'],
      ['public', 'INDEX', 'event_outbox_webhook_fanout_processing_locked_idx'],
      ['public', 'INDEX', 'idx_fk_ediel_test_run_locks_a4a5ed47195f49b5'],
      ['public', 'INDEX', 'integration_api_requests_created_idx'],
      ['public', 'INDEX', 'metering_values_portal_consumption_idx'],
      ['public', 'INDEX', 'normalized_metering_values_portal_facility_keyset_idx'],
      ['public', 'INDEX', 'platform_energy_lookup_cache_expires_idx'],
      ['public', 'INDEX', 'spot_price_intervals_active_range_idx'],
      ['public', 'INDEX', 'ux_inbound_email_messages_company_sender_interchange'],
      ['public', 'INDEX', 'ux_inbound_email_messages_company_sender_tx_external'],
      ['public', 'INDEX', 'webhook_deliveries_processing_locked_idx'],
      ['public', 'POLICY', 'ediel_agt_readiness ediel_agt_readiness_service_role_all'],
      ['public', 'POLICY', 'ediel_test_run_locks ediel_test_run_locks_service_role_all'],
      ['public', 'POLICY', 'ediel_unlinked_test_messages ediel_unlinked_test_messages_service_role_all'],
      ['public', 'ROW SECURITY', 'ediel_agt_readiness'],
      ['public', 'ROW SECURITY', 'ediel_test_run_locks'],
      ['public', 'ROW SECURITY', 'ediel_unlinked_test_messages'],
      ['public', 'TABLE', 'customer_portal_write_idempotency'],
      ['public', 'TABLE', 'domain_events'],
      ['public', 'TABLE', 'ediel_agt_readiness'],
      ['public', 'TABLE', 'ediel_certificate_directory_cache'],
      ['public', 'TABLE', 'ediel_test_run_locks'],
      ['public', 'TABLE', 'ediel_unlinked_test_messages'],
      ['public', 'TRIGGER', 'ediel_agt_readiness gridex_history_truncate_guard'],
      ['public', 'TRIGGER', 'ediel_outbox ediel_transient_refusal_outbox_fence'],
      ['public', 'TRIGGER', 'ediel_test_run_locks gridex_history_truncate_guard'],
      ['public', 'VIEW', 'gridex_portal_current_metering_values_v1'],
      ['public', 'VIEW', 'gridex_work_queue_v'],
    ],
    ac0048c2WriterUnchanged: false,
    ac0048c2WriterChanges: {
      // 20261202030001 adds the reader and patches is_bound_v1; 20261201100400 fixes envelope precedence.
      names: ['gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1'],
      definitions: [
        ['gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'],
        ['gridex_ediel_header_negative_birth', 'FUNCTION', 'is_bound_v1(public.ediel_messages, boolean)'],
        ['gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'],
        ['gridex_ediel_header_negative_birth', 'FUNCTION', 'is_bound_v1(public.ediel_messages, boolean)'],
        ['gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'],
      ],
      acl: [['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION classify_utilts_missing_bgm_v1(raw text)']],
    },
    ac0048c2ContrlUnchanged: true,
    customerSyncChanged: [
      ['public', 'ACL', 'FUNCTION gridex_create_customer_sync_document_v1(p_company_id uuid, p_customer_id uuid, p_api_client_id uuid, p_document_id uuid, p_document jsonb, p_customer_number text, p_external_customer_id text)'],
      ['public', 'FUNCTION', 'gridex_create_customer_sync_document_v1(uuid, uuid, uuid, uuid, jsonb, text, text)'],
    ],
    customerSyncWriterDefinitionsUnchanged: true,
    customerSyncWriterAclsUnchanged: true,
    invoiceChanged: [
      ['public', 'ACL', 'FUNCTION gridex_read_partner_site_invoice_page_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_from_issued_at timestamp with time zone, p_until_issued_at timestamp with time zone, p_after_issued_at timestamp with time zone, p_after_id uuid)'],
      ['public', 'FUNCTION', 'gridex_prepare_consolidated_invoice_v1(uuid, uuid, text, text, text, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_read_partner_site_invoice_page_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, timestamp with time zone, uuid)'],
      ['public', 'FUNCTION', 'gridex_register_grouped_invoice_correction_v1(uuid, uuid, uuid, uuid, uuid, uuid, text)'],
      ['public', 'FUNCTION', 'gridex_register_invoice_correction_v1(uuid, uuid, uuid, uuid, uuid, uuid, text)'],
    ],
    invoiceWriterDefinitionsUnchanged: true,
    invoiceWriterAclsUnchanged: true,
    billnegChanged: [
      ['gridex_invoice_groups', 'ACL', 'FUNCTION read_correction_origin_v1(p_company_id uuid, p_invoice_id uuid, p_original_underlay_id uuid)'],
      ['gridex_invoice_groups', 'FUNCTION', 'read_correction_origin_v1(uuid, uuid, uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_read_invoice_correction_origin_v1(p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_original_underlay_id uuid)'],
      ['public', 'FUNCTION', 'gridex_read_invoice_correction_origin_v1(uuid, uuid, uuid, uuid)'],
    ],
    billnegOnlyAddsObjects: true,
    billnegWriterDefinitionsUnchanged: true,
    billnegWriterAclsUnchanged: true,
    successorAddedNames: ['gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1',
      'gridex_received_sources.planned_move_out_supply_window_v1'],
    successorRemovedNames: [],
    changedObjects: [['gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text)']],
    writerCounts: [251, 251, 251, 252, 253, 253, 253, 253],
    writerDefinitionDigests: [
      ...Array(3).fill('23866bb938ea1230a1f623073c436ae3d6583b5518378d0ee8eabd403eeb383d'),
      '6880c7a0e51874f0138f333d8d6f0a46d6c354a68e045807a8ee4e47510d7929',
      ...Array(4).fill('b9a3e3ddf44f4bbf596928b5bd280ae6b483490d5933117c96e9c1017281577f'),
    ],
    historicalDefinitionsIdentical: true,
    writerAclCounts: [251, 251, 251, 252, 253, 253, 253, 253],
    historicalAclsIdentical: true,
    currentAddedNames: ['gridex_ediel_transport.accepted_source_projection_current_v1'],
    currentRemovedNames: [],
    currentChangedDefinitions: [
      'gridex_business_expectations.mutate_v1',
      'gridex_ediel_technical_ack.envelope',
      'gridex_ediel_transport.accepted_source_basis_v1',
      'gridex_method_expectations.mutate_before_requested_method_original_v1',
      'gridex_received_sources.wire_tokens_bounded_v1',
      'gridex_utilts_binding.wire_tokens_v1',
    ],
    currentAddedAcls: [[
      'gridex_ediel_transport', 'ACL', 'FUNCTION accepted_source_projection_current_v1(p_message public.ediel_messages)',
    ]],
    currentInheritedAclsUnchanged: true,
    '949InWriter': false,
    beforeCatalogPin: '5cce4d76375c81a8a8b38ee40c323e1aeb0b8b39b0aaae5d06924d88ecd76e0a',
    // The successor adds only classify_utilts_missing_bgm_v1 (absent from BASE), so the
    // same-replay BASE rows keep 96e5dbbc while the post-forward writer preimage moves.
    writerProfiles: [
      { schema: capturedSessionAckSchema, count: true, canonical: true, installSpec: { function_count: 253,
        canonical_definitions_sha256: 'b9a3e3ddf44f4bbf596928b5bd280ae6b483490d5933117c96e9c1017281577f',
        before_catalog_sha256: '5cce4d76375c81a8a8b38ee40c323e1aeb0b8b39b0aaae5d06924d88ecd76e0a' } },
      { schema: capturedAc0048c2Schema, count: true, canonical: true, installSpec: { function_count: 254,
        canonical_definitions_sha256: '9ed2595034990063895cb4af2126c090ab34276e56d5336633758f03f21b27ea',
        before_catalog_sha256: '94a5886d0e004ad87a21b0519e8a14fdd18b28906c840b0572a9b188ba29794e' } },
    ],
    // 6ce5e818 (20261202190000) changes only the staff role profile, outside the writer closure.
    // The current capture 9bf7c287 adds only the T3-017 restore (persist_series_v2) to the observed catalog; the writer closure is unchanged.
    roleProfileSchema: capturedT3017RestoreSchema,
    roleProfileChanged: [['gridex_utilts_binding', 'FUNCTION', 'persist_series_v2(uuid, text, uuid, text, jsonb)'], ['public', 'FUNCTION', 'gridex_staff_role_profile_v1(text)']],
    roleProfileWriterUnchanged: true,
    roleProfileWriterProfile: true,
    // 836f2d95 (d19d45037) changes 396 catalog objects, all from 20261203* forwards. The 254 writer
    // names and definitions stay 9ed25950; the only writer ACL change adds EXECUTE on the auth.uid()
    // session-actor helper for the NOLOGIN NOINHERIT CONNECTION LIMIT 0 inspection reader
    // (20261203050200_ediel_price_series_invoice_inspection_rpc.sql:109). CONTRL is unchanged.
    followupSchema: capturedFollowupSchema,
    followupChangedCount: 396,
    followupChangedListSha256: '48187211a6fbf167c4fa1b9a78f7632d25cda72fdb28abdf5c659c3695276b27',
    followupWriterNamesUnchanged: true,
    followupWriterDefinitionsUnchanged: true,
    followupWriterAclChanges: {
      '["public", "ACL", "FUNCTION ediel_retention_session_actor_v1()"]': [[],
        ['GRANT ALL ON FUNCTION public.ediel_retention_session_actor_v1() TO gridex_price_series_inspection_reader;']],
    },
    followupContrlUnchanged: true,
    followupWriterProfile: true,
    // 800b91b2 (928fc621f) changes exactly the eight objects of 20261203120000; no writer name,
    // definition or ACL changes and the new helper has no API-role grant (REVOKE ALL FROM PUBLIC only).
    rcSchema: capturedRcFollowupSchema,
    rcChanged: [
      ['public', 'ACL', 'FUNCTION gridex_ediel_message_restriction_customer_v1(p_company_id uuid, p_message_id uuid)'],
      ['public', 'FK CONSTRAINT', 'invoice_due_day_deviations invoice_due_day_deviations_customer_fk'],
      ['public', 'FUNCTION', 'gridex_ediel_message_restriction_customer_v1(uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_ediel_restriction_case_facts_v1(uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_ediel_restriction_hold_tg_v1()'],
      ['public', 'FUNCTION', 'gridex_ediel_restriction_process_gate_v1(uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_freeze_invoice_due_date_v1(uuid, uuid, date, integer, boolean)'],
      ['public', 'FUNCTION', 'gridex_outbound_item_restriction_target_v1(uuid, text, uuid)'],
    ],
    rcWriterUnchanged: true,
    rcContrlUnchanged: true,
    rcWriterProfile: true,
    // 4a4a4050 (P9, 20261204100000) changes exactly 18 table ACLs, each only losing privileges
    // (TRUNCATE/REFERENCES/TRIGGER); no writer name, definition, ACL or CONTRL object changes.
    p9Schema: capturedP9GrantRevocationSchema,
    p9Changed: [
      ['public', 'ACL', 'TABLE company_capabilities'],
      ['public', 'ACL', 'TABLE contract_publication_revisions'],
      ['public', 'ACL', 'TABLE customer_application_workflow_events'],
      ['public', 'ACL', 'TABLE customer_application_workflows'],
      ['public', 'ACL', 'TABLE customer_case_events'],
      ['public', 'ACL', 'TABLE customer_lifecycle_events'],
      ['public', 'ACL', 'TABLE ediel_agt_readiness'],
      ['public', 'ACL', 'TABLE ediel_engine_runs'],
      ['public', 'ACL', 'TABLE ediel_test_run_locks'],
      ['public', 'ACL', 'TABLE ediel_unlinked_test_messages'],
      ['public', 'ACL', 'TABLE grid_owner_access_agreements'],
      ['public', 'ACL', 'TABLE inbound_ediel_match_attempts'],
      ['public', 'ACL', 'TABLE inbound_ediel_parse_results'],
      ['public', 'ACL', 'TABLE inbound_email_attachments'],
      ['public', 'ACL', 'TABLE meter_reading_series'],
      ['public', 'ACL', 'TABLE meter_reading_values'],
      ['public', 'ACL', 'TABLE metering_requirements'],
      ['public', 'ACL', 'TABLE tenant_email_domains'],
    ],
    p9AclNarrowingOnly: true,
    p9WriterUnchanged: true,
    p9ContrlUnchanged: true,
    p9WriterProfile: true,
    // 52401c3f (P11 merged over P9) only adds the ten fresh-install legacy tables (20261204163000) and
    // their ACL, comment, keys, indexes, policies, RLS flag and truncate guards; nothing existing
    // changes, no function changes; writer closure, ACLs and CONTRL are byte-identical to 4a4a4050.
    p11Schema: capturedP11OnP9Schema,
    p11ChangedCount: 154,
    p11ChangedListSha256: '50eb940dce993ac043dadd6638bfc1000cab5b79a94d5e7b97c087ac18a2bd79',
    p11OnlyAdditions: true,
    p11ChangedKinds: ['ACL', 'COMMENT', 'CONSTRAINT', 'FK CONSTRAINT', 'INDEX', 'POLICY', 'ROW SECURITY', 'TABLE', 'TRIGGER'],
    p11EveryObjectOnNewLegacyTable: true,
    p11WriterUnchanged: true,
    p11ContrlUnchanged: true,
    p11WriterProfile: true,
    // f4b6432f (PR #1289 retention purge 20261205100000..100300 over 52401c3f) adds the purge tables, queue, archive/retention
    // tables, their functions, keys, indexes, RLS and ACLs; it modifies only four existing function bodies
    // (erasure apply/scope/violations and audit19_source_contract_v1), none in the writer closure.
    // Writer names, definitions, function ACLs and CONTRL are byte-identical to 52401c3f.
    p12Schema: capturedRetentionPurgeSchema,
    p12ChangedCount: 55,
    p12ChangedListSha256: '057ddf82a8940ec353d76a93ac8208fcaed6b289bd1ecbd43a6a2d29822ba33d',
    p12ModifiedExisting: [
      ['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)'],
      ['public', 'FUNCTION', 'gridex_customer_erasure_apply_v1(uuid, uuid, uuid, uuid, text[])'],
      ['public', 'FUNCTION', 'gridex_customer_erasure_scope_v1(uuid, uuid, jsonb, jsonb)'],
      ['public', 'FUNCTION', 'gridex_customer_erasure_violations_v1(uuid, uuid)'],
    ],
    p12ChangedKinds: ['ACL', 'CONSTRAINT', 'FUNCTION', 'INDEX', 'ROW SECURITY', 'TABLE'],
    p12WriterUnchanged: true,
    p12ContrlUnchanged: true,
    p12WriterProfile: true,
    // c7756e00 (PR #1291, 20261206090000/090100 over f4b6432f) changes only the audit19 helper body,
    // outside the writer closure; writer names, definitions, ACLs and CONTRL are byte-identical.
    p13Schema: capturedAudit19UnregSchema,
    p13Changed: [['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)']],
    p13WriterUnchanged: true,
    p13ContrlUnchanged: true,
    p13WriterProfile: true,
    // 57f286d3 (PR #1294 P4 critical-row audit 20261207100000..100300 over c7756e00) adds audit triggers, the
    // restrictive company-less audit_logs read policy and changes the audit trigger body; of the c7756e00 catalog
    // only the AUDIT19 contract body is modified. Writer names, definitions, function ACLs and CONTRL are unchanged.
    p14Schema: capturedP4AuditSchema,
    p14ChangedCount: 46,
    p14ChangedListSha256: '169c5f36c5daf667b02b19c577af7819403d3420861ba220638abaebdc90dede',
    p14ModifiedExisting: [['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)']],
    p14ChangedKinds: ['ACL', 'FUNCTION', 'POLICY', 'TRIGGER'],
    p14WriterUnchanged: true,
    p14ContrlUnchanged: true,
    p14WriterProfile: true,
    portalWriterProfile: true,
    portalSchema: capturedPortalRetentionSchema,
    // d7f592e7 (PR #1292) adds the portal retention tables/RPCs/triggers; of the 57f286d3 catalog only the AUDIT19
    // contract body and the record_target_guard_v1 narrow exception are modified. Writers and CONTRL unchanged.
    portalChangedCount: 44,
    portalChangedListSha256: '125c81ae00cfbb88a38eec30d5496dd81b10cab437335fd79597da14e25fb9c8',
    portalModifiedExisting: [['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)'], ['gridex_ediel_retention', 'FUNCTION', 'record_target_guard_v1()']],
    portalChangedKinds: ['ACL', 'CONSTRAINT', 'FUNCTION', 'INDEX', 'ROW SECURITY', 'TABLE', 'TRIGGER'],
    portalWriterUnchanged: true,
    portalContrlUnchanged: true,
    fiscalSchema: capturedRetentionFiscalYearSchema,
    fiscalChanged: [
      ['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)'],
      ['public', 'FUNCTION', 'gridex_customer_erasure_plan_v1(uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_customer_retention_until_v1(uuid)'],
    ],
    fiscalWriterUnchanged: true,
    fiscalContrlUnchanged: true,
    fiscalWriterProfile: true,
    sysactorWriterProfile: true,
    sysactorSchema: capturedSysActorSchema,
    // 92dcc049 (PR #1298) only adds the system-actor functions/trigger and their ACLs; nothing in the 42bc6c41
    // catalog is modified. Writers and CONTRL unchanged.
    sysactorChangedCount: 8,
    sysactorChangedListSha256: '351cdcc73a0becd36cd6c702346303b83a480466e854164acecbc7afc880e1f3',
    sysactorModifiedExisting: [],
    sysactorChangedKinds: ['ACL', 'FUNCTION', 'TRIGGER'],
    sysactorWriterUnchanged: true,
    sysactorContrlUnchanged: true,
    wipeWriterProfile: true,
    wipeSchema: capturedTestWipeSchema,
    // b47ba9d0 (PR #1293) only adds the storage-deletion queue table (constraints, RLS, ACL) and its job functions;
    // nothing in the 92dcc049 catalog is modified. Writers and CONTRL unchanged.
    wipeChangedCount: 8,
    wipeChangedListSha256: '356769dd13fb66122bdde85416089d82691e387d2b8d013a8ef8721add2fe40d',
    wipeModifiedExisting: [],
    wipeChangedKinds: ['ACL', 'CONSTRAINT', 'FUNCTION', 'ROW SECURITY', 'TABLE'],
    wipeWriterUnchanged: true,
    wipeContrlUnchanged: true,
    termWriterProfile: true,
    termSchema: capturedTerm0105Schema,
    // f3e10bd1 (PR #1305) only replaces gridex_store_billing_underlay (TERM01.05 price-basis contract scope).
    termChangedCount: 1,
    termChangedListSha256: '83dd0e6fe6c96c939a40c5206291b4879bbcd49c9483cf852537ff0ea356d1d0',
    termModifiedExisting: [['public', 'FUNCTION', 'gridex_store_billing_underlay(uuid, jsonb, jsonb, uuid)']],
    termChangedKinds: ['FUNCTION'],
    termWriterUnchanged: true,
    termContrlUnchanged: true,
    batchWriterProfile: true,
    batchSchema: capturedSchemaBatchSchema,
    batchChangedCount: 41,
    batchChangedListSha256: 'bee31509007a8fa01e49958e24d74bdeea01e0d73bc22189a6ef8ecabd109b65',
    batchModifiedExisting: [['public', 'FUNCTION', 'gridex_mirror_invoice_provider_portal_status(uuid, uuid, text, jsonb)'], ['public', 'TABLE', 'companies']],
    batchChangedKinds: ['ACL', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'POLICY', 'ROW SECURITY', 'TABLE', 'TRIGGER'],
    batchWriterUnchanged: true,
    batchContrlUnchanged: true,
    creditWriterProfile: true,
    creditSchema: capturedCreditSchema,
    creditChangedCount: 54,
    creditChangedListSha256: '62a2be74070d58e268b984e5b311ca8936ca4b99a52a34ccda410d52e1ae32d6',
    creditModifiedExisting: [
      ['public', 'ACL', 'FUNCTION gridex_new_public_resource_reference(p_prefix text)'],
      ['public', 'ACL', 'FUNCTION portal_document_reference_value_v1(p_company_id uuid, p_source text)'],
    ],
    creditChangedKinds: ['ACL', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'ROW SECURITY', 'TABLE', 'TRIGGER'],
    creditWriterUnchanged: true,
    creditContrlUnchanged: true,
    b1319WriterProfile: true,
    b1319Schema: capturedBatch1319Schema,
    b1319ChangedCount: 16,
    b1319ChangedListSha256: '2dac80de66c8c2a17d9f5e1cf6c0277e30ad9a2884d96f68226dd500478ff86d',
    b1319ModifiedExisting: [
      ['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)'],
      ['public', 'ACL', 'FUNCTION gridex_purge_customer_derived_data_v1(p_company_id uuid, p_actor_user_id uuid, p_categories text[], p_dry_run boolean)'],
      ['public', 'FUNCTION', 'gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean)'],
      ['public', 'FUNCTION', 'gridex_upsert_public_contract_offer(uuid, uuid, text, jsonb, jsonb, uuid)'],
      ['public', 'TABLE', 'public_contract_offers'],
    ],
    b1319ChangedKinds: ['ACL', 'FUNCTION', 'INDEX', 'TABLE'],
    b1319WriterUnchanged: true,
    b1319ContrlUnchanged: true,
    // Step-1 schema batch PR #1336 takes S1-E (PR #1331) into the DB01 writer closure, approved under the DB01
    // ownership mandate: the Z03 power-of-attorney send gate (20261208550000) and the normalised Swedish identity
    // (20261208560000). Four writer definitions change (gridex_bilateral_prodat.outbound_capability_v1,
    // gridex_regulated_supply.scope_v1, gridex_supply_rescission.scope_v1, public.gridex_assert_supplier_switch_ready)
    // and four functions join it (public.gridex_supplier_switch_power_of_attorney_v1, public.gridex_normalize_swedish_identity,
    // public.gridex_swedish_legal_identity_v1, public.gridex_swedish_legal_identity_unusable_v1), so the writer is no
    // longer unchanged and 025b4f3c gets its own 258/51e34e3d profile. CONTRL stays unchanged. The post-forward
    // writer preimage a5499dc0 is the receipt of DB01 run 47907598638, job 146936174930.
    s1WriterProfile: false,
    s1Schema: capturedS1BatchSchema,
    s1ChangedCount: 84,
    s1ChangedListSha256: '7f039b5b259b516fc57a7e6a9b7c12549ce320d2fb22063fef38d26f7908b499',
    s1ModifiedExisting: [
      ['gridex_bilateral_prodat', 'FUNCTION', 'bind_switch_h_v1(uuid, uuid, uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'closure_scope_v1(uuid, uuid, uuid, timestamp with time zone)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'confirm_closure_end_v1(uuid, uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'confirm_h_end_v1(uuid, uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'confirm_h_start_mixed_v1(uuid, uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'confirm_h_start_v1(uuid, uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'outbound_capability_v1(uuid, uuid, text, text)'],
      ['gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'],
      ['gridex_ediel_wire_namespace', 'FUNCTION', 'reserve(public.ediel_messages)'],
      ['gridex_received_sources', 'FUNCTION', 'apply_supply_before_legal_context_v1(uuid, uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'normal_switch_confirm_mixed_v1(uuid, uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'normal_switch_confirm_v1(uuid, uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'normal_switch_scope_effect_v1(uuid, uuid, uuid, jsonb, uuid[], uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_address_source_basis_v1(uuid, uuid)'],
      ['gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_supply_rescission', 'FUNCTION', 'confirm_end_v1(uuid, uuid, uuid)'],
      ['gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['public', 'FUNCTION', 'ediel_bind_switch_correction_before_method_v1(uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'ediel_bind_switch_original_before_method_v1(uuid, uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_assert_supplier_switch_ready(uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_commit_customer_application_provisioning(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb)'],
      ['public', 'FUNCTION', 'gridex_gate_inbound_z02_required_payload()'],
      ['public', 'POLICY', 'ediel_brp_settings gridex_perf_authenticated_select_v1'],
    ],
    s1ChangedKinds: ['ACL', 'COMMENT', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'POLICY', 'ROW SECURITY', 'SCHEMA', 'TABLE', 'TRIGGER'],
    s1WriterUnchanged: false,
    s1ContrlUnchanged: true,
    s1WriterNamesAdded: ['public.gridex_normalize_swedish_identity', 'public.gridex_supplier_switch_power_of_attorney_v1',
      'public.gridex_swedish_legal_identity_unusable_v1', 'public.gridex_swedish_legal_identity_v1'],
    s1WriterNamesRemoved: [],
    s1WriterDefinitionsChanged: [
      ['gridex_bilateral_prodat', 'FUNCTION', 'outbound_capability_v1(uuid, uuid, text, text)'],
      ['gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_assert_supplier_switch_ready(uuid, uuid)'],
    ],
    s1WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 258,
      canonical_definitions_sha256: '51e34e3d301da8d19a981db10cdd0ae11883528c449f421d675e9eec584624fa',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: 'a5499dc0ddee37b261d3f5305fb3e0cab9797458d9606713c3ee72cf6186cc4e' } },
    // Step-2 train PR #1349 (TR-09 stage_v1, Z04L/Z14 overdue, EU 2026/855 reply/hold, removed supplier start floor)
    // changes objects outside the DB01 writer closure, reviewed and approved under the DB01 ownership mandate: the
    // closure keeps 025b4f3c's 258/51e34e3d profile byte for byte, and CONTRL stays unchanged.
    s2WriterProfile: false,
    s2Schema: capturedS2TrainSchema,
    s2ChangedCount: 43,
    s2ChangedListSha256: '0230386e89b6559e559bf95e3d998e7904f85576601fd7951d009d9a8e760062',
    s2ModifiedExisting: [
      ['gridex_transport_exception', 'FUNCTION', 'stage_v1(jsonb, jsonb)'],
      ['public', 'ACL', 'FUNCTION gridex_guard_manual_supplier_start_floor_v1()'],
      ['public', 'FUNCTION', 'gridex_apply_manual_commercial_reply_v1(uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_guard_manual_supplier_start_floor_v1()'],
      ['public', 'FUNCTION', 'gridex_guard_manual_supplier_transport_entry_v1()'],
      ['public', 'FUNCTION', 'gridex_hold_manual_counterparty_reply_v1(uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_record_inbound_overdue_task_v1(uuid, uuid, text, timestamp with time zone, integer)'],
      ['public', 'TRIGGER', 'supplier_switch_requests gridex_manual_supplier_start_floor_v1'],
    ],
    s2ChangedKinds: ['ACL', 'COMMENT', 'CONSTRAINT', 'FUNCTION', 'INDEX', 'ROW SECURITY', 'SCHEMA', 'SEQUENCE', 'TABLE', 'TRIGGER'],
    s2WriterUnchanged: true,
    s2ContrlUnchanged: true,
    s2WriterNamesAdded: [],
    s2WriterNamesRemoved: [],
    s2WriterDefinitionsChanged: [],
    s2WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 258,
      canonical_definitions_sha256: '51e34e3d301da8d19a981db10cdd0ae11883528c449f421d675e9eec584624fa',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: 'a5499dc0ddee37b261d3f5305fb3e0cab9797458d9606713c3ee72cf6186cc4e' } },
    // Step-3 train PR #1354 (energy sharing, BRP loss restoration, termination grid notice, assigned supply information,
    // transport agent agreement, rule edition) changes objects outside the DB01 writer closure, reviewed under the DB01
    // ownership mandate: the closure keeps bdd7df35's 258/51e34e3d profile byte for byte, and CONTRL stays unchanged.
    s3WriterProfile: false,
    s3Schema: capturedS3TrainSchema,
    // +2: the ACK causality second-precision bodies of 20261208840000 (PR #1361); outside the writer closure and CONTRL.
    s3ChangedCount: 83,
    s3ChangedListSha256: '83308f051fa835977b9e4f67c659d32dd0e6d827715006cd61fdd201dae740c3',
    s3ModifiedExisting: [
      ['gridex_ack_authority', 'FUNCTION', 'apply_before_committed_replay_v1(uuid, text, uuid, uuid, uuid)'],
      ['gridex_brp_changes', 'FUNCTION', 'context_before_supply_physical_scope_v1(uuid, uuid, uuid, boolean)'],
      ['gridex_ediel_source_rules', 'FUNCTION', 'read_ack_source_before_basis_v1(uuid, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_staff_role_profile_v1(text)'],
      ['public', 'TABLE', 'tenant_counterparty_relations'],
    ],
    s3ChangedKinds: ['ACL', 'COMMENT', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'POLICY', 'ROW SECURITY', 'TABLE', 'TRIGGER'],
    s3WriterUnchanged: true,
    s3ContrlUnchanged: true,
    s3WriterNamesAdded: [],
    s3WriterNamesRemoved: [],
    s3WriterDefinitionsChanged: [],
    s3WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 258,
      canonical_definitions_sha256: '51e34e3d301da8d19a981db10cdd0ae11883528c449f421d675e9eec584624fa',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: 'a5499dc0ddee37b261d3f5305fb3e0cab9797458d9606713c3ee72cf6186cc4e' } },
    // Combined train PR #1362 (step 4: capability fingerprint gates, requeue journal, certificate trust four eyes
    // and CRL snapshots, drift alarms, SMTP throttle limits, PRODAT plaintext stage; step 1: company-scoped SELECT
    // policies; step 6: rule edition; step 9: data attribution) changes objects outside the DB01 writer closure,
    // compared with 38c80a3c under the DB01 ownership mandate: the closure keeps the 258/51e34e3d profile byte
    // for byte, and CONTRL stays unchanged.
    s4WriterProfile: false,
    s4Schema: capturedS4TrainSchema,
    s4ChangedCount: 346,
    s4ChangedListSha256: '1efb5fdbce1672a0a12976c31e40e87c9e669df1f6cf7609119ca1fae3bc6965',
    // Modified existing objects, all outside the writer closure: the trust read takes its CRLs from the latest
    // snapshots, the readiness capture and its two public callers bind the capability fingerprint instead of the
    // release, the three outbound-source predicates exempt a requeue replacement, stage_v1 admits PRODAT plaintext
    // without a recipient certificate (20261208830000), the 21 open SELECT policies are replaced by company-scoped
    // ones (20261210100000), and step 9 changes the periodic reason projection, the switch meter-start index and
    // columns on customers, meter_reading_series, metering_permissions and powers_of_attorney.
    s4ModifiedExisting: [
      ['gridex_certificate_trust', 'FUNCTION', 'read_v1(uuid, text, text)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'capture_before_route_dependencies_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text)'],
      ['gridex_ediel_services', 'FUNCTION', 'periodic_reason_projection_v1(uuid, text, uuid)'],
      ['gridex_transport_exception', 'FUNCTION', 'stage_v1(jsonb, jsonb)'],
      ['public', 'CONSTRAINT', 'ediel_messages ediel_ack_business_legacy_scope_excl'],
      ['public', 'FUNCTION', 'ediel_record_scoped_capability_evidence_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text, text, uuid[], timestamp with time zone)'],
      ['public', 'FUNCTION', 'ediel_require_scoped_capability_for_message_v1(uuid, uuid)'],
      ['public', 'INDEX', 'ux_ediel_ack_related'],
      ['public', 'INDEX', 'ux_ediel_outbound_source'],
      ['public', 'INDEX', 'ux_switch_company_meter_start_contract'],
      ['public', 'POLICY', 'ediel_ai_list_imports gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_ai_list_runs gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_business_errors gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_counterparties gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_error_rules ediel_error_rules_authenticated_read'],
      ['public', 'POLICY', 'ediel_masterdata_reconciliation_items gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_message_events gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_message_splits gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_messages gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_permission_cases gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_route_history gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_routing_decisions gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_system_test_settings gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'ediel_transport_profiles gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'metering_period_gaps gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'metering_points gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'metering_values gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'normalized_metering_values gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'powers_of_attorney gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'supplier_switch_events gridex_perf_authenticated_select_v1'],
      ['public', 'POLICY', 'supplier_switch_requests gridex_perf_authenticated_select_v1'],
      ['public', 'TABLE', 'customers'],
      ['public', 'TABLE', 'ediel_mailboxes'],
      ['public', 'TABLE', 'ediel_messages'],
      ['public', 'TABLE', 'meter_reading_series'],
      ['public', 'TABLE', 'metering_permissions'],
      ['public', 'TABLE', 'platform_release_receipts'],
      ['public', 'TABLE', 'powers_of_attorney'],
    ],
    s4ChangedKinds: ['ACL', 'COMMENT', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'POLICY', 'ROW SECURITY', 'TABLE', 'TRIGGER', 'VIEW'],
    s4WriterUnchanged: true,
    s4ContrlUnchanged: true,
    s4WriterNamesAdded: [],
    s4WriterNamesRemoved: [],
    s4WriterDefinitionsChanged: [],
    s4WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 258,
      canonical_definitions_sha256: '51e34e3d301da8d19a981db10cdd0ae11883528c449f421d675e9eec584624fa',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: 'a5499dc0ddee37b261d3f5305fb3e0cab9797458d9606713c3ee72cf6186cc4e' } },
    // Train #1362 head 85614098f over 4e30d381: s8b (20261213000100), the duplicate-response SG3 fix and steps
    // 10-11 rest (20261213100000-20261213100300). Unlike s4, the writer closure changes: four writer definitions
    // change and shift_due_to_business_day_v1 joins: its own 259/2ae0dd78 profile. The post-forward writer
    // preimage 5e2330fe is the receipt of DB01 run 48693814840, job 149675717094 (PASS guard qualification).
    s5ChangedCount: 77,
    s5ChangedKinds: [
      'ACL',
      'CHECK CONSTRAINT',
      'CONSTRAINT',
      'FK CONSTRAINT',
      'FUNCTION',
      'INDEX',
      'POLICY',
      'ROW SECURITY',
      'TABLE',
      'TRIGGER',
    ],
    s5ChangedListSha256: '9e58483608b0f1e6765a2d3da2acccfd6a0df0c32b997b6b9dfc6de0c8c387a1',
    s5ContrlUnchanged: true,
    s5ModifiedExisting: [
      [
        'gridex_business_expectations',
        'FUNCTION',
        'mutate_v1(jsonb)',
      ],
      [
        'gridex_e66_intake',
        'FUNCTION',
        'offset_rejection_request_v1(uuid, text, uuid, uuid)',
      ],
      [
        'gridex_ediel_duplicate_responses',
        'FUNCTION',
        'require_wire_v1(text, text, jsonb)',
      ],
      [
        'gridex_method_expectations',
        'FUNCTION',
        'mutate_before_requested_method_original_v1(jsonb)',
      ],
      [
        'gridex_method_expectations',
        'FUNCTION',
        'require_binding_v1(public.ediel_messages, jsonb)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'gridex_apply_exact_z02_core_before_current_source_v1(uuid, uuid, uuid, uuid, uuid, uuid, uuid)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'normal_switch_confirm_mixed_v1(uuid, uuid, uuid)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'normal_switch_confirm_v1(uuid, uuid, uuid)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'normal_switch_scope_effect_v1(uuid, uuid, uuid, jsonb, uuid[], uuid)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'production_contract_source_before_site_v1(uuid, uuid, uuid, text)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'received_z14_reporting_source_basis_v1(uuid, uuid)',
      ],
      [
        'gridex_received_sources',
        'FUNCTION',
        'z02_address_source_basis_v1(uuid, uuid)',
      ],
      [
        'gridex_service_permission',
        'FUNCTION',
        'current_request_timing_v1(uuid, uuid, uuid, bigint, boolean)',
      ],
      [
        'gridex_service_permission',
        'FUNCTION',
        'evaluate_request_period_v1(text, timestamp with time zone, timestamp with time zone, date, date, date)',
      ],
      [
        'gridex_switch_cancellations',
        'FUNCTION',
        'context_v1(uuid, uuid, uuid, boolean)',
      ],
      [
        'public',
        'INDEX',
        'ux_ediel_inbound_interchange',
      ],
      [
        'public',
        'TABLE',
        'ediel_drift_alarms',
      ],
      [
        'public',
        'TABLE',
        'ediel_retention_bounds',
      ],
    ],
    s5Schema: capturedS4RestSchema,
    s5WriterDefinitionsChanged: [
      [
        'gridex_business_expectations',
        'FUNCTION',
        'mutate_v1(jsonb)',
      ],
      [
        'gridex_ediel_duplicate_responses',
        'FUNCTION',
        'require_wire_v1(text, text, jsonb)',
      ],
      [
        'gridex_method_expectations',
        'FUNCTION',
        'mutate_before_requested_method_original_v1(jsonb)',
      ],
      [
        'gridex_method_expectations',
        'FUNCTION',
        'require_binding_v1(public.ediel_messages, jsonb)',
      ],
    ],
    s5WriterNamesAdded: [
      'gridex_business_expectations.shift_due_to_business_day_v1',
    ],
    s5WriterNamesRemoved: [],
    s5WriterProfile: false,
    s5WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s5WriterUnchanged: false,
    // Train #1362 head 2824d7af9 over 0d15cf19: 20261213104100 drops only the customer_protected_identities company
    // guard policy, outside the writer closure (259/2ae0dd78 unchanged, CONTRL unchanged). The replay of this schema
    // also installs customer_legal_records; its writer preimage 5e2330fe is the receipt of DB01 run 48717165765,
    // job 149754431374 (PASS guard qualification).
    s6ChangedCount: 1,
    s6ChangedKinds: ['POLICY'],
    s6ChangedListSha256: '7644f0b1a080d7fac01b578cf9aef019c514394619ed0806833c4ea4277fff4e',
    s6ContrlUnchanged: true,
    s6ModifiedExisting: [['public', 'POLICY', 'customer_protected_identities customer_protected_identities_company_guard']],
    s6Schema: capturedS4ProtSchema,
    s6WriterDefinitionsChanged: [],
    s6WriterNamesAdded: [],
    s6WriterNamesRemoved: [],
    s6WriterProfile: false,
    s6WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s6WriterUnchanged: true,
    // PR #1383 head 5d3dc23ac over 8bbba44e: Z09B notice exemption, inbound split child per UNH, rule edition and
    // CRL LDAP/CDP sources change objects outside the writer closure (259/2ae0dd78 and CONTRL unchanged). Its
    // writer preimage 5e2330fe is the receipt of DB01 run 48777192011, job 149956034711 (PASS guard qualification).
    s7ChangedCount: 18,
    s7ChangedKinds: ['ACL', 'COMMENT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'TABLE'],
    s7ChangedListSha256: '3984cc417ad1a66bb7b63e379cfc3fbc723ec33372866c2c2e46cb61fb3f600f',
    s7ContrlUnchanged: true,
    s7ModifiedExisting: [
      ['gridex_certificate_trust', 'FUNCTION', 'propose_v2(uuid, jsonb, bytea, jsonb)'],
      ['gridex_certificate_trust', 'FUNCTION', 'read_v1(uuid, text, text)'],
      ['gridex_certificate_trust', 'TABLE', 'crl_sources'],
      ['public', 'TABLE', 'inbound_email_messages'],
    ],
    s7Schema: capturedS8RestSchema,
    s7WriterDefinitionsChanged: [],
    s7WriterNamesAdded: [],
    s7WriterNamesRemoved: [],
    s7WriterProfile: false,
    s7WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s7WriterUnchanged: true,
    // PR #1383 head 6bbc15014 over 1292d63f: the withdrawal business-day end (20261213200000) and the audit19
    // requalification of gridex_register_contract_withdrawal_case_v1 (20261213200150) lie outside the writer closure
    // (259/2ae0dd78 and CONTRL unchanged). Its writer preimage 5e2330fe is the receipt of DB01 run 48789058525,
    // job 149996947594 (PASS guard qualification).
    s8ChangedCount: 5,
    s8ChangedKinds: ['ACL', 'COMMENT', 'FUNCTION'],
    s8ChangedListSha256: '4e8ebc0fb2da592569bdde483e347e0c2eaa8b4b4055098a176dbf70d65c71d9',
    s8ContrlUnchanged: true,
    s8ModifiedExisting: [
      ['gridex_ediel_retention', 'FUNCTION', 'audit19_source_contract_v1(text)'],
      ['public', 'FUNCTION', 'gridex_register_contract_withdrawal_case_v1(uuid, uuid, uuid, uuid, uuid, uuid, uuid, timestamp with time zone, text, text, text, jsonb)'],
    ],
    s8Schema: capturedS8WithdrawalSchema,
    s8WriterDefinitionsChanged: [],
    s8WriterNamesAdded: [],
    s8WriterNamesRemoved: [],
    s8WriterProfile: false,
    s8WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s8WriterUnchanged: true,
    // PR #1383 head 77387ff9e over ec8a1562: only ux_inbound_email_split_child becomes company-scoped (F-8),
    // outside the writer closure (259/2ae0dd78 and CONTRL unchanged). Its writer preimage 5e2330fe is the receipt
    // of DB01 run 48832491988, job 150150526677 (PASS guard qualification).
    s9ChangedCount: 1,
    s9ChangedKinds: ['INDEX'],
    s9ChangedListSha256: '4ef5446f24bc0a54196738f8c0327a91dff94e30c3288551c5dd875caca42174',
    s9ContrlUnchanged: true,
    s9ModifiedExisting: [['public', 'INDEX', 'ux_inbound_email_split_child']],
    s9Schema: capturedS8SplitScopeSchema,
    s9WriterDefinitionsChanged: [],
    s9WriterNamesAdded: [],
    s9WriterNamesRemoved: [],
    s9WriterProfile: false,
    s9WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s9WriterUnchanged: true,
    // PR #1392 head d49880a2a over 89d6e0ea: Z14/Z13 second causality, DGI held pending approval, the rule log
    // measurements table with its retention class and the release receipt migration head by name change objects
    // outside the writer closure (259/2ae0dd78 and CONTRL unchanged). Its writer preimage 5e2330fe is the receipt
    // of DB01 run 48878652208, job 150314024043 (PASS guard qualification).
    s10ChangedCount: 15,
    s10ChangedKinds: ['ACL', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'POLICY', 'ROW SECURITY', 'TABLE'],
    s10ChangedListSha256: 'eb2f4f17379469f0d1fe5cbffdc5062121c6dca189489928e2df195a16b795ee',
    s10ContrlUnchanged: true,
    s10ModifiedExisting: [
      ['gridex_ediel_services', 'FUNCTION', 'periodic_reason_projection_v1(uuid, text, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'received_z14_reporting_source_basis_v1(uuid, uuid)'],
      ['public', 'FUNCTION', 'ediel_record_capability_release_receipt_v1(text, text, text, text, text, jsonb)'],
      ['public', 'FUNCTION', 'gridex_purge_ediel_operational_logs_v1(text, integer, timestamp with time zone)'],
    ],
    s10Schema: capturedReleaseReceiptSchema,
    s10WriterDefinitionsChanged: [],
    s10WriterNamesAdded: [],
    s10WriterNamesRemoved: [],
    s10WriterProfile: false,
    s10WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s10WriterUnchanged: true,
    // PR #1436 head 8027a273c over fc324c3d: the CRL source system proposals (20261213900000) only add objects
    // (no existing object modified), all outside the writer closure (259/2ae0dd78 and CONTRL unchanged). Its writer
    // preimage 5e2330fe is the receipt of DB01 run 49012174895, job 150753890507 (PASS guard qualification).
    s11ChangedCount: 38,
    s11ChangedKinds: ['ACL', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'POLICY', 'ROW SECURITY', 'TABLE', 'TRIGGER'],
    s11ChangedListSha256: 'f995a101d82527fb1b329fc32d2aba5fdc8e8ff72a9aa1e4cb09fb21b5fd3458',
    s11ContrlUnchanged: true,
    s11ModifiedExisting: [],
    s11Schema: capturedCrlProposalSchema,
    s11WriterDefinitionsChanged: [],
    s11WriterNamesAdded: [],
    s11WriterNamesRemoved: [],
    s11WriterProfile: false,
    s11WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s11WriterUnchanged: true,
    // PR #1441 head e4245813d over 08bc56d5: 20261214010000 only extends the ediel_drift_alarms alarm kind check
    // (one existing TABLE object), outside the writer closure (259/2ae0dd78 and CONTRL unchanged). Its writer
    // preimage 5e2330fe is the receipt of DB01 run 49047077741, job 150866967144 (PASS guard qualification).
    s12ChangedCount: 1,
    s12ChangedKinds: ['TABLE'],
    s12ChangedListSha256: '772d27e7ef0e4cfe08a1502b3ea0c1889a5ba17057650cdadff56151f708b916',
    s12ContrlUnchanged: true,
    s12ModifiedExisting: [['public', 'TABLE', 'ediel_drift_alarms']],
    s12Schema: capturedHeldE66SweepAlarmSchema,
    s12WriterDefinitionsChanged: [],
    s12WriterNamesAdded: [],
    s12WriterNamesRemoved: [],
    s12WriterProfile: false,
    s12WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s12WriterUnchanged: true,
    // PR #1446 head 01f5558c1 over 8a69196c: 20261214100000 revokes TRUNCATE from anon and authenticated. Only 398
    // existing table ACL objects change, each exactly by that revoke; writer closure (259/2ae0dd78), its function ACLs
    // and CONTRL are unchanged. Its writer preimage 5e2330fe is the receipt of DB01 run 49092826549, job 151013007792
    // (PASS guard qualification).
    s13ChangedCount: 398,
    s13ChangedKinds: ['ACL'],
    s13ChangedListSha256: '8e997a0c1a55dce03af5d696d38852a99bcd3d2a9d5e83681f803a0adafccad3',
    s13ContrlUnchanged: true,
    s13ModifiedExistingCount: 398,
    s13OnlyApiTruncateRevoked: true,
    s13Schema: capturedRevokeTruncateSchema,
    s13WriterDefinitionsChanged: [],
    s13WriterNamesAdded: [],
    s13WriterNamesRemoved: [],
    s13WriterProfile: false,
    s13WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s13WriterUnchanged: true,
    // PR #1455 head 922744da3 over 88f2eaa0: 20261214200000 and 20261214600000 only replace four function bodies
    // (two ediel_read_* readers return the row's company scope; CRL source decide/proposals require a platform
    // superadmin), outside the writer closure (259/2ae0dd78, its function ACLs and CONTRL unchanged); no ACL changes.
    // Its writer preimage 5e2330fe is the receipt of DB01 run 49129862991, job 151130179900 (PASS guard qualification).
    s14ChangedCount: 4,
    s14ChangedKinds: ['FUNCTION'],
    s14ChangedList: [
      ['gridex_certificate_trust', 'FUNCTION', 'crl_source_decide_v1(uuid, uuid, uuid, text)'],
      ['gridex_certificate_trust', 'FUNCTION', 'crl_source_proposals_v1(uuid, uuid)'],
      ['public', 'FUNCTION', 'ediel_read_beneficiary_export_v1(uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'ediel_read_requested_customer_change_v1(uuid, uuid, uuid, boolean)'],
    ],
    s14ChangedListSha256: '48ff0f07cb3b6b117216866f5b1e4f42be3209cb538d8270d6f21e1102990994',
    s14ContrlUnchanged: true,
    s14ModifiedExistingCount: 4,
    s14Schema: capturedEdi07CrlAdminSchema,
    s14WriterDefinitionsChanged: [],
    s14WriterNamesAdded: [],
    s14WriterNamesRemoved: [],
    s14WriterProfile: false,
    s14WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s14WriterUnchanged: true,
    // PR #1456 head cb0c0d8c9 over 92e5d186: 20261215000000 only adds the service_role-only SECURITY DEFINER function
    // public.gridex_avtalslank_preparation_v1 and its ACL (no existing object modified), outside the writer closure
    // (259/2ae0dd78, its function ACLs and CONTRL unchanged). Its writer preimage 5e2330fe is the receipt of DB01 run
    // 49153562094, job 151205785197 (PASS guard qualification).
    s15ChangedCount: 2,
    s15ChangedKinds: ['ACL', 'FUNCTION'],
    s15ChangedList: [
      ['public', 'ACL', 'FUNCTION gridex_avtalslank_preparation_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_id uuid, p_revision timestamp with time zone, p_publication_id uuid, p_price_snapshot_id uuid, p_legal_bundle_id uuid, p_provider_org uuid, p_intent_sha256 text, p_contract_sha256 text, p_poa_sha256 text, p_lease_id uuid, p_result jsonb)'],
      ['public', 'FUNCTION', 'gridex_avtalslank_preparation_v1(uuid, uuid, uuid, uuid, timestamp with time zone, uuid, uuid, uuid, uuid, text, text, text, uuid, jsonb)'],
    ],
    s15ChangedListSha256: 'f348d80de38a7fa6c4d8a1ffe02d39ab2d2f32db11eaae56577b5a2fb279e19c',
    s15ContrlUnchanged: true,
    s15ModifiedExistingCount: 0,
    s15Schema: capturedAvtalslankPreparationSchema,
    s15WriterDefinitionsChanged: [],
    s15WriterNamesAdded: [],
    s15WriterNamesRemoved: [],
    s15WriterProfile: false,
    s15WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s15WriterUnchanged: true,
    // PR #1462 head e8497ab11 over 4871ff7a: 20261214800000 adds the service_role-only purge outstanding-count function;
    // 20261215200000 replaces the body (and comment) of gridex_record_customer_contract_event_v1 and adds the trigger
    // function gridex_guard_customer_contract_termination_notice_v1 with its customer_contracts trigger. None of these is
    // in the writer closure (259/2ae0dd78, its function ACLs and CONTRL unchanged). Its writer preimage 5e2330fe is the
    // receipt of DB01 run 49181145480, job 151294093470 (PASS guard qualification).
    s16ChangedCount: 7,
    s16ChangedKinds: ['ACL', 'COMMENT', 'FUNCTION', 'TRIGGER'],
    s16ChangedList: [
      ['public', 'ACL', 'FUNCTION gridex_customer_data_purge_file_outstanding_v1(p_company_id uuid, p_max_attempts integer)'],
      ['public', 'ACL', 'FUNCTION gridex_guard_customer_contract_termination_notice_v1()'],
      ['public', 'COMMENT', 'FUNCTION gridex_record_customer_contract_event_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_event_type text, p_happened_at timestamp with time zone, p_note text, p_metadata jsonb, p_actor_user_id uuid, p_derived_ends_at timestamp with time zone, p_idempotency_key text)'],
      ['public', 'FUNCTION', 'gridex_customer_data_purge_file_outstanding_v1(uuid, integer)'],
      ['public', 'FUNCTION', 'gridex_guard_customer_contract_termination_notice_v1()'],
      ['public', 'FUNCTION', 'gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamp with time zone, text, jsonb, uuid, timestamp with time zone, text)'],
      ['public', 'TRIGGER', 'customer_contracts customer_contracts_termination_notice_first_wins'],
    ],
    s16ChangedListSha256: '1b14d9f57658563159997aa26838777c4bd16050997fbfc8e1b9111f53234548',
    s16ContrlUnchanged: true,
    s16ModifiedExistingCount: 2,
    s16Schema: capturedTerminationFirstNoticeSchema,
    s16WriterDefinitionsChanged: [],
    s16WriterNamesAdded: [],
    s16WriterNamesRemoved: [],
    s16WriterProfile: false,
    s16WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s16WriterUnchanged: true,
    // Exact delta from caaa9dcb6 to workspace capture 49343838520.
    s17ChangedCount: 11,
    s17ChangedKinds: ['ACL', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'INDEX', 'TABLE', 'TRIGGER'],
    s17ChangedList: [
      ['public', 'ACL', 'FUNCTION gridex_bind_company_workspace()'],
      ['public', 'ACL', 'FUNCTION gridex_provision_company_workspace(p_command jsonb)'],
      ['public', 'CONSTRAINT', 'companies companies_id_org_key'],
      ['public', 'FK CONSTRAINT', 'companies companies_workspace_owner'],
      ['public', 'FUNCTION', 'canonical_provision_company_v1_unchecked(jsonb)'],
      ['public', 'FUNCTION', 'gridex_bind_company_workspace()'],
      ['public', 'FUNCTION', 'gridex_provision_company_workspace(jsonb)'],
      ['public', 'INDEX', 'companies_workspace_owner_idx'],
      ['public', 'INDEX', 'ux_companies_normalized_org'],
      ['public', 'TABLE', 'companies'],
      ['public', 'TRIGGER', 'companies gridex_workspace_binding'],
    ],
    s17ChangedListSha256: 'f61f63a40d6386cbb1ddadadb28e11f2d81eb8428558de54b6d0ded7defc26df',
    s17ContrlUnchanged: true,
    s17ModifiedExistingCount: 3,
    s17Schema: capturedWorkspaceSchema,
    s17WriterDefinitionsChanged: [],
    s17WriterNamesAdded: [],
    s17WriterNamesRemoved: [],
    s17WriterProfile: false,
    s17WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s17WriterUnchanged: true,
    // Exact delta from 6d1bf8f81 to calendar capture 49390570238.
    s18ChangedCount: 2,
    s18ChangedKinds: ['FUNCTION'],
    s18ChangedList: [
      ['public', 'FUNCTION', 'gridex_guard_customer_contract_termination_notice_v1()'],
      ['public', 'FUNCTION', 'gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamp with time zone, text, jsonb, uuid, timestamp with time zone, text)'],
    ],
    s18ChangedListSha256: '82f1254699418ff005c8c1d82d3e20daa10c71db8bbd14fdd84c43585674ff83',
    s18ContrlUnchanged: true,
    s18ModifiedExistingCount: 2,
    s18Schema: capturedNoticeCalendarSchema,
    s18WriterDefinitionsChanged: [],
    s18WriterNamesAdded: [],
    s18WriterNamesRemoved: [],
    s18WriterProfile: false,
    s18WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s18WriterUnchanged: true,
    // Capture 49529315474 adds only the service RPC and its grant.
    s19ChangedCount: 2,
    s19ChangedKinds: ['ACL', 'FUNCTION'],
    s19ChangedList: [
      ['public', 'ACL', 'FUNCTION canonical_claim_initial_admin_invite(p_company_id uuid, p_key text)'],
      ['public', 'FUNCTION', 'canonical_claim_initial_admin_invite(uuid, text)'],
    ],
    s19ChangedListSha256: 'd410bc0c2f0abd1dc686a84194f21e498c30186e8d3a8c6a7cb99ae95f03df95',
    s19ContrlUnchanged: true,
    s19ModifiedExistingCount: 0,
    s19Schema: capturedInitialInviteSchema,
    s19WriterDefinitionsChanged: [],
    s19WriterNamesAdded: [],
    s19WriterNamesRemoved: [],
    s19WriterProfile: false,
    s19WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s19WriterUnchanged: true,
    // DB176 adds 26 objects and modifies 13 existing ones.
    s20ChangedCount: 39,
    s20ChangedKinds: ['ACL', 'CONSTRAINT', 'FK CONSTRAINT', 'FUNCTION', 'TABLE', 'TRIGGER'],
    s20ChangedList: [
      ['gridex_e66_intake', 'ACL', 'FUNCTION hold_missing_peak_v1(p_company uuid, p_environment text, p_mailbox uuid, p_source uuid, p_actor uuid, p_lease uuid, p_assessment uuid, p_tx text)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION hold_peak_energy_v1(p_company uuid, p_environment text, p_mailbox uuid, p_source uuid, p_actor uuid, p_lease uuid, p_assessment uuid, p_tx text)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION is_missing_peak_v1(p_raw text, p_application text, p_tx text)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION is_peak_energy_v1(p_raw text, p_application text, p_tx text)'],
      ['gridex_e66_intake', 'CONSTRAINT', 'missing_peak_holds missing_peak_holds_pkey'],
      ['gridex_e66_intake', 'FK CONSTRAINT', 'missing_peak_holds missing_peak_holds_source_id_fkey'],
      ['gridex_e66_intake', 'FUNCTION', 'hold_missing_peak_v1(uuid, text, uuid, uuid, uuid, uuid, uuid, text)'],
      ['gridex_e66_intake', 'FUNCTION', 'hold_peak_energy_v1(uuid, text, uuid, uuid, uuid, uuid, uuid, text)'],
      ['gridex_e66_intake', 'FUNCTION', 'is_missing_peak_v1(text, text, text)'],
      ['gridex_e66_intake', 'FUNCTION', 'is_peak_energy_v1(text, text, text)'],
      ['gridex_e66_intake', 'FUNCTION', 'read_mixed_e73_evidence_v1(uuid, text, uuid, uuid, text)'],
      ['gridex_e66_intake', 'TABLE', 'missing_peak_holds'],
      ['gridex_e66_request_retry', 'FUNCTION', 'attempt(gridex_e66_request_retry.commands, boolean)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'message_reference_profile_violation_v1(text)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'source_scope(public.ediel_messages)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION dgi_e73_authorized_v1(m public.ediel_messages, actor uuid)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION dgi_e73_binding_v1(m public.ediel_messages)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION dgi_e73_guard_v1()'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION dgi_z14_facts_v1(raw text, point_id text, area text, installation text, requested tstzrange, mode_code text, li text, external_id text, line_no integer, payload jsonb, own jsonb)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION e66_reply_reference_v1(raw text, env text, proof jsonb)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION e66_sync_sources_match_v1(q public.grid_owner_data_requests, env text, actor uuid, source_id uuid, outbound_id uuid, value_ids uuid[])'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION e73_reply_parties_v1(raw text, environment text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'decimal_rules_v1(jsonb, text, text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'dgi_e73_authorized_v1(public.ediel_messages, uuid)'],
      ['gridex_utilts_binding', 'FUNCTION', 'dgi_e73_binding_v1(public.ediel_messages)'],
      ['gridex_utilts_binding', 'FUNCTION', 'dgi_e73_guard_v1()'],
      ['gridex_utilts_binding', 'FUNCTION', 'dgi_z14_facts_v1(text, text, text, text, tstzrange, text, text, text, integer, jsonb, jsonb)'],
      ['gridex_utilts_binding', 'FUNCTION', 'e66_reply_reference_v1(text, text, jsonb)'],
      ['gridex_utilts_binding', 'FUNCTION', 'e66_sync_sources_match_v1(public.grid_owner_data_requests, text, uuid, uuid, uuid, uuid[])'],
      ['gridex_utilts_binding', 'FUNCTION', 'e73_reply_parties_v1(text, text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'e73_request_wire_range_v1(text, text, text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'validate_decimal_source_v2(jsonb, jsonb, text)'],
      ['public', 'FUNCTION', 'gridex_commit_e66_qualification_v1(uuid, text, uuid, uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_enforce_supplier_utilts_outbound_v1()'],
      ['public', 'FUNCTION', 'gridex_list_due_contract_end_notices_v1(date, integer)'],
      ['public', 'FUNCTION', 'gridex_match_e66_to_sent_e73_reference_v1(uuid, text, uuid, text)'],
      ['public', 'FUNCTION', 'gridex_read_sent_e73_period_v1(uuid, uuid, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_sync_current_e66_request_v1(uuid, uuid, uuid, uuid, uuid[], jsonb)'],
      ['public', 'TRIGGER', 'ediel_messages trg_gridex_dgi_e73_guard_v1'],
    ],
    s20ChangedListSha256: '218c74e723b2745ba4950e7e7ce161997c4790932f77d96c141df077246910ae',
    s20ContrlUnchanged: true,
    s20ModifiedExistingCount: 13,
    s20Schema: capturedDb176Schema,
    s20WriterDefinitionsChanged: [],
    s20WriterNamesAdded: [],
    s20WriterNamesRemoved: [],
    s20WriterProfile: false,
    s20WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2ae0dd783e1773c90ddd5be46565db9c36409accee003c229c3bdf3a15d73d81',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '5e2330fe59b140e1ec4ba805240f9bd1406e02583113b5fd85541d1314f4197e' } },
    s20WriterUnchanged: true,
    s21ChangedCount: 4,
    s21ChangedKinds: ['ACL', 'FUNCTION', 'TRIGGER'],
    s21ChangedList: [
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION guard_queue_profile_v1()'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'guard_queue_profile_v1()'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'],
      ['public', 'TRIGGER', 'ediel_outbox ediel_outbox_reply_profile_admission'],
    ],
    s21ChangedListSha256: 'de165c0ef34081672d27f384969fd09b7c12fd8c37c7f90c814fea69f217407b',
    s21ContrlUnchanged: true,
    s21ModifiedExistingCount: 1,
    s28Schema: capturedAgtScopeSchema,
    s28ChangedList: [
      ['gridex_ediel_readiness', 'ACL', 'FUNCTION agt_current_for_agent_change(p_company uuid, p_role text, p_family text, p_tested timestamp with time zone)'],
      ['gridex_ediel_readiness', 'ACL', 'FUNCTION record_agent_change()'],
      ['gridex_ediel_readiness', 'FUNCTION', 'agt_current_for_agent_change(uuid, text, text, timestamp with time zone)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'record_agent_change()'],
      ['public', 'FUNCTION', 'ediel_record_scoped_capability_evidence_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text, text, uuid[], timestamp with time zone)'],
      ['public', 'FUNCTION', 'ediel_scoped_capability_readiness_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text)'],
      ['public', 'TRIGGER', 'tenant_counterparty_relations ediel_record_agent_change'],
    ],
    s28Modified: [
      ['public', 'FUNCTION', 'ediel_record_scoped_capability_evidence_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text, text, uuid[], timestamp with time zone)'],
      ['public', 'FUNCTION', 'ediel_scoped_capability_readiness_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text)'],
    ],
    s28WriterUnchanged: true,
    s28ProfileUnchanged: true,
    s29Schema: capturedE73MonthSchema,
    s29ChangedList: [['public', 'TABLE', 'grid_owner_data_requests']],
    s29Modified: [['public', 'TABLE', 'grid_owner_data_requests']],
    s29WriterUnchanged: true,
    s29ProfileUnchanged: true,
    s30Schema: capturedBindingSchema,
    s30ChangedList: [
      ['gridex_billing_source', 'TRIGGER', 'underlay_bindings billing_binding_close_preliminary_watch_tg'],
      ['gridex_received_sources', 'FUNCTION', 'supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)'],
      ['public', 'FUNCTION', 'activate_customer_supply_v1(uuid, uuid, uuid, date, uuid, text)'],
      ['public', 'FUNCTION', 'gridex_close_preliminary_billing_watch_v1()'],
      ['public', 'FUNCTION', 'gridex_customer_legal_allowed_keys_v1(text)'],
      ['public', 'FUNCTION', 'gridex_finalize_supplier_switch_activation(uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_finalize_supplier_switch_v1(uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_record_customer_legal_event_v1(uuid, text, jsonb, uuid)'],
      ['public', 'INDEX', 'customer_legal_records_identity_uidx'],
      ['public', 'TRIGGER', 'customer_legal_records customer_legal_records_reconcile_watch'],
      ['public', 'TRIGGER', 'normalized_metering_values normalized_metering_values_close_preliminary_watch_tg'],
    ],
    s30Modified: [
      ['gridex_received_sources', 'FUNCTION', 'supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)'],
      ['public', 'FUNCTION', 'activate_customer_supply_v1(uuid, uuid, uuid, date, uuid, text)'],
      ['public', 'FUNCTION', 'gridex_close_preliminary_billing_watch_v1()'],
      ['public', 'FUNCTION', 'gridex_customer_legal_allowed_keys_v1(text)'],
      ['public', 'FUNCTION', 'gridex_finalize_supplier_switch_activation(uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'gridex_finalize_supplier_switch_v1(uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_record_customer_legal_event_v1(uuid, text, jsonb, uuid)'],
      ['public', 'INDEX', 'customer_legal_records_identity_uidx'],
      ['public', 'TRIGGER', 'normalized_metering_values normalized_metering_values_close_preliminary_watch_tg'],
    ],
    s30WriterUnchanged: true,
    s30ProfileDelta: true,
    s31Schema: capturedR15Schema,
    s31ChangedList: [
      ['gridex_received_sources', 'FUNCTION', 'apply_permission_group_v1(uuid, uuid, uuid, uuid, jsonb, uuid, jsonb, boolean)'],
    ],
    s31Modified: [
      ['gridex_received_sources', 'FUNCTION', 'apply_permission_group_v1(uuid, uuid, uuid, uuid, jsonb, uuid, jsonb, boolean)'],
    ],
    s32Schema: capturedNoticePrecisionSchema,
    s32ChangedList: [
      ['public', 'FUNCTION', 'gridex_complete_termination_grid_notice_v1(uuid, uuid, timestamp with time zone, text, text, uuid, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_mark_termination_grid_notice_overdue_v1(uuid, uuid, timestamp with time zone, text)'],
      ['public', 'FUNCTION', 'gridex_record_termination_grid_notice_task_v1(uuid, uuid, timestamp with time zone, timestamp with time zone, text, text, date, text, text)'],
    ],
    s32Modified: [
      ['public', 'FUNCTION', 'gridex_complete_termination_grid_notice_v1(uuid, uuid, timestamp with time zone, text, text, uuid, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_mark_termination_grid_notice_overdue_v1(uuid, uuid, timestamp with time zone, text)'],
      ['public', 'FUNCTION', 'gridex_record_termination_grid_notice_task_v1(uuid, uuid, timestamp with time zone, timestamp with time zone, text, text, date, text, text)'],
    ],
    s32WriterUnchanged: true,
    s32ProfileUnchanged: true,
    s33Schema: capturedE33SettlementSchema,
    s33ChangedList: [
      ['-', 'ACL', 'SCHEMA gridex_catalog_purge'],
      ['-', 'SCHEMA', 'gridex_catalog_purge'],
      ['gridex_catalog_purge', 'ACL', 'FUNCTION delete_authorized_v1(p_company_id uuid)'],
      ['gridex_catalog_purge', 'COMMENT', 'TABLE active_runs'],
      ['gridex_catalog_purge', 'CONSTRAINT', 'active_runs active_runs_pkey'],
      ['gridex_catalog_purge', 'FUNCTION', 'delete_authorized_v1(uuid)'],
      ['gridex_catalog_purge', 'TABLE', 'active_runs'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION guard_settlement_recipient_v1()'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION settlement_recipient_review_v1(p_raw text, p_code text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'guard_settlement_recipient_v1()'],
      ['gridex_utilts_binding', 'FUNCTION', 'settlement_recipient_review_v1(text, text)'],
      ['public', 'ACL', 'FUNCTION gridex_purge_unused_company_catalog_v1(p_company_id uuid, p_reason text, p_confirm text)'],
      ['public', 'ACL', 'FUNCTION gridex_purge_unused_company_catalog_v2(p_company_id uuid, p_reason text, p_confirm text)'],
      ['public', 'COMMENT', 'FUNCTION gridex_purge_unused_company_catalog_v1(p_company_id uuid, p_reason text, p_confirm text)'],
      ['public', 'COMMENT', 'FUNCTION gridex_purge_unused_company_catalog_v2(p_company_id uuid, p_reason text, p_confirm text)'],
      ['public', 'FUNCTION', 'gridex_capture_portfolio_monthly_price_history()'],
      ['public', 'FUNCTION', 'gridex_guard_portfolio_estimate_history()'],
      ['public', 'FUNCTION', 'gridex_lock_commercial_child()'],
      ['public', 'FUNCTION', 'gridex_prevent_locked_portfolio_price_mutation()'],
      ['public', 'FUNCTION', 'gridex_protect_closed_contract_delete()'],
      ['public', 'FUNCTION', 'gridex_purge_unused_company_catalog_v1(uuid, text, text)'],
      ['public', 'FUNCTION', 'gridex_purge_unused_company_catalog_v2(uuid, text, text)'],
      ['public', 'TRIGGER', 'ediel_ack_transaction_results settlement_recipient_ack_guard'],
      ['public', 'TRIGGER', 'meter_reading_series settlement_recipient_series_guard'],
    ],
    s33Modified: [
      ['public', 'FUNCTION', 'gridex_capture_portfolio_monthly_price_history()'],
      ['public', 'FUNCTION', 'gridex_guard_portfolio_estimate_history()'],
      ['public', 'FUNCTION', 'gridex_lock_commercial_child()'],
      ['public', 'FUNCTION', 'gridex_prevent_locked_portfolio_price_mutation()'],
      ['public', 'FUNCTION', 'gridex_protect_closed_contract_delete()'],
    ],
    s33WriterUnchanged: true,
    s33ProfileUnchanged: true,
    s34Schema: capturedT26G03Schema,
    s34ChangedList: [
      ['gridex_ediel_ack_replay', 'FUNCTION', 'beneficiary_series_page_filtered_v2(uuid, uuid, uuid, bigint, text, uuid, text[], timestamp with time zone, timestamp with time zone, integer, timestamp with time zone, uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_complete_termination_grid_notice_v1(p_company_id uuid, p_task_id uuid, p_notified_at timestamp with time zone, p_channel text, p_receipt_reference text, p_actor_user_id uuid, p_recorded_at timestamp with time zone)'],
      ['public', 'ACL', 'FUNCTION gridex_complete_termination_grid_notice_v2(p_company_id uuid, p_task_id uuid, p_notified_at timestamp with time zone, p_channel text, p_receipt_reference text, p_recipient_ediel_id text, p_actor_user_id uuid, p_recorded_at timestamp with time zone)'],
      ['public', 'ACL', 'FUNCTION gridex_record_supplier_termination_withdrawal_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_terminated_at timestamp with time zone, p_registered_at timestamp with time zone, p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text, p_supply_end_on date, p_note text, p_actor_user_id uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_record_termination_grid_notice_task_v1(p_company_id uuid, p_customer_contract_id uuid, p_registered_at timestamp with time zone, p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text, p_source_event text)'],
      ['public', 'FUNCTION', 'gridex_complete_termination_grid_notice_v2(uuid, uuid, timestamp with time zone, text, text, text, uuid, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_record_supplier_termination_withdrawal_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, timestamp with time zone, text, text, date, text, date, text, uuid)'],
      ['public', 'TABLE', 'customer_contract_events'],
    ],
    s34Modified: [
      ['gridex_ediel_ack_replay', 'FUNCTION', 'beneficiary_series_page_filtered_v2(uuid, uuid, uuid, bigint, text, uuid, text[], timestamp with time zone, timestamp with time zone, integer, timestamp with time zone, uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_complete_termination_grid_notice_v1(p_company_id uuid, p_task_id uuid, p_notified_at timestamp with time zone, p_channel text, p_receipt_reference text, p_actor_user_id uuid, p_recorded_at timestamp with time zone)'],
      ['public', 'ACL', 'FUNCTION gridex_record_termination_grid_notice_task_v1(p_company_id uuid, p_customer_contract_id uuid, p_registered_at timestamp with time zone, p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text, p_source_event text)'],
      ['public', 'TABLE', 'customer_contract_events'],
    ],
    s34WriterUnchanged: true,
    s34ProfileUnchanged: true,
    s35Schema: capturedConvergenceSchema,
    s35ChangedList: [
      ['public', 'ACL', 'FUNCTION gridex_approve_grid_owner_termination_notice_channel_v1(p_grid_owner_id uuid, p_channel_type text, p_address text, p_evidence_reference text, p_actor_user_id uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_revoke_grid_owner_termination_notice_channel_v1(p_grid_owner_id uuid, p_channel_id uuid, p_actor_user_id uuid)'],
      ['public', 'ACL', 'TABLE grid_owner_termination_notice_channels'],
      ['public', 'CONSTRAINT', 'grid_owner_termination_notice_channels grid_owner_termination_notice_channels_pkey'],
      ['public', 'FK CONSTRAINT', 'grid_owner_termination_notice_channels grid_owner_termination_notice_channels_grid_owner_id_fkey'],
      ['public', 'FUNCTION', 'gridex_approve_grid_owner_termination_notice_channel_v1(uuid, text, text, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_complete_termination_grid_notice_v2(uuid, uuid, timestamp with time zone, text, text, text, uuid, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_record_supplier_termination_withdrawal_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, timestamp with time zone, text, text, date, text, date, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_revoke_grid_owner_termination_notice_channel_v1(uuid, uuid, uuid)'],
      ['public', 'INDEX', 'grid_owner_termination_notice_channels_active_uidx'],
      ['public', 'POLICY', 'grid_owner_termination_notice_channels grid_owner_termination_notice_channels_platform_read'],
      ['public', 'ROW SECURITY', 'grid_owner_termination_notice_channels'],
      ['public', 'TABLE', 'grid_owner_termination_notice_channels'],
    ],
    s35Modified: [
      ['public', 'FUNCTION', 'gridex_complete_termination_grid_notice_v2(uuid, uuid, timestamp with time zone, text, text, text, uuid, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_record_supplier_termination_withdrawal_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, timestamp with time zone, text, text, date, text, date, text, uuid)'],
    ],
    s35WriterUnchanged: true,
    s35ProfileUnchanged: true,
    s36Schema: capturedTerminationNoticeReceivedSchema,
    s36ChangedList: [
      ['public', 'COMMENT', 'COLUMN customer_contracts.termination_notice_received_at'],
      ['public', 'FUNCTION', 'gridex_approve_grid_owner_termination_notice_channel_v1(uuid, text, text, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamp with time zone, text, jsonb, uuid, timestamp with time zone, text)'],
      ['public', 'FUNCTION', 'gridex_revoke_grid_owner_termination_notice_channel_v1(uuid, uuid, uuid)'],
      ['public', 'TABLE', 'customer_contracts'],
    ],
    s36Modified: [
      ['public', 'FUNCTION', 'gridex_approve_grid_owner_termination_notice_channel_v1(uuid, text, text, text, uuid)'],
      ['public', 'FUNCTION', 'gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamp with time zone, text, jsonb, uuid, timestamp with time zone, text)'],
      ['public', 'FUNCTION', 'gridex_revoke_grid_owner_termination_notice_channel_v1(uuid, uuid, uuid)'],
      ['public', 'TABLE', 'customer_contracts'],
    ],
    s36WriterUnchanged: true,
    s36ProfileUnchanged: true,
    s37Schema: capturedNoticeReceivedGuardSchema,
    s37ChangedList: [
      ['public', 'ACL', 'FUNCTION gridex_guard_customer_contract_notice_received_v1()'],
      ['public', 'FUNCTION', 'gridex_guard_customer_contract_notice_received_v1()'],
      ['public', 'TRIGGER', 'customer_contracts customer_contracts_notice_received_command_only'],
    ],
    s37Modified: [],
    s37WriterUnchanged: true,
    s37ProfileUnchanged: true,
    // 20261222050000: value lists on 39 tables, one exclusion constraint, one view and six function bodies.
    // Only the accepted-source projection is in the writer closure; it now treats every received CONTRL
    // answer as answered. Names, ACLs and the replay preimage of the closure are unchanged.
    s38Schema: capturedValueConstraintsSchema,
    s38ChangedList: [
      ['gridex_received_sources', 'FUNCTION', 'assess_recovery_source_v1(uuid, uuid, uuid, uuid, uuid, uuid, text)'],
      ['public', 'CONSTRAINT', 'billing_underlays billing_underlays_live_period_excl'],
      ['public', 'FUNCTION', 'ediel_consume_prodat_retry_authorization_v1(uuid, uuid, uuid, uuid, uuid, uuid)'],
      ['public', 'FUNCTION', 'ediel_originate_requested_change_before_scope_fence_v1(uuid, uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'ediel_project_accepted_source_state_v1(uuid, text, uuid, uuid, text)'],
      ['public', 'FUNCTION', 'gridex_escalate_overdue_z01_responses(integer)'],
      ['public', 'FUNCTION', 'gridex_import_billing_underlays_v1(uuid, uuid, jsonb, jsonb)'],
      ['public', 'TABLE', 'auth_email_events'],
      ['public', 'TABLE', 'billing_underlays'],
      ['public', 'TABLE', 'communication_routes'],
      ['public', 'TABLE', 'company_invitations'],
      ['public', 'TABLE', 'company_onboarding_tasks'],
      ['public', 'TABLE', 'contract_offers'],
      ['public', 'TABLE', 'customer_addresses'],
      ['public', 'TABLE', 'customer_authorization_documents'],
      ['public', 'TABLE', 'customer_cases'],
      ['public', 'TABLE', 'customer_contacts'],
      ['public', 'TABLE', 'customer_contracts'],
      ['public', 'TABLE', 'customer_info_requests'],
      ['public', 'TABLE', 'customer_lifecycle_decisions'],
      ['public', 'TABLE', 'customer_operation_tasks'],
      ['public', 'TABLE', 'customer_sites'],
      ['public', 'TABLE', 'ediel_certificate_refresh_jobs'],
      ['public', 'TABLE', 'ediel_inbound_cases'],
      ['public', 'TABLE', 'ediel_message_events'],
      ['public', 'TABLE', 'ediel_message_rules'],
      ['public', 'TABLE', 'ediel_message_validation_issues'],
      ['public', 'TABLE', 'ediel_messages'],
      ['public', 'TABLE', 'ediel_route_profiles'],
      ['public', 'TABLE', 'ediel_test_run_messages'],
      ['public', 'TABLE', 'ediel_test_runs'],
      ['public', 'TABLE', 'facility_data_quality_issues'],
      ['public', 'TABLE', 'grid_owner_data_requests'],
      ['public', 'TABLE', 'integration_api_clients'],
      ['public', 'TABLE', 'manual_email_outbox'],
      ['public', 'TABLE', 'metering_points'],
      ['public', 'TABLE', 'metering_values'],
      ['public', 'TABLE', 'outbound_dispatch_events'],
      ['public', 'TABLE', 'outbound_requests'],
      ['public', 'TABLE', 'partner_exports'],
      ['public', 'TABLE', 'powers_of_attorney'],
      ['public', 'TABLE', 'price_areas'],
      ['public', 'TABLE', 'supplier_switch_requests'],
      ['public', 'TABLE', 'user_permission_overrides'],
      ['public', 'TABLE', 'user_profiles'],
      ['public', 'TABLE', 'user_roles'],
      ['public', 'VIEW', 'ediel_message_ack_state_v'],
    ],
    s38Added: [['public', 'CONSTRAINT', 'billing_underlays billing_underlays_live_period_excl']],
    s38Removed: [],
    s38WriterNamesAndAclUnchanged: true,
    s38WriterDefinitionsChanged: [['public', 'FUNCTION', 'ediel_project_accepted_source_state_v1(uuid, text, uuid, uuid, text)']],
    s38ProjectionOnlyAcceptsAnswers: true,
    s38WriterProfileCheck: { canonical: true, delta: {
      canonical_definitions_sha256: 'e1536396c325c00516755e50770285425d8087a986afbf27e575f75768d1fea0',
      projection_successor_body: '410c86cf697b244b26dafa38e4a886a06b3916f51c992ab83c3af545b9e30032',
    } },
    // 20261222100000 to 20261223920100: every changed identity is in the fixture. Only the unattributed intake
    // selector is in the writer closure, and it is also a guard body, so the replay preimage has the new body.
    s39Schema: capturedCombinedDeliverySchema,
    s39ChangedList: combinedDelivery.changed,
    s39Modified: combinedDelivery.modified,
    // 20261223500000 replaces it with one unique index for the protection and one for the grid binding.
    // 20261223920100 drops policies that can no longer reach anyone.
    s39Removed: combinedDelivery.removed,
    s39WriterNamesAndAclUnchanged: true,
    s39WriterDefinitionsChanged: [['gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)']],
    s39SelectionBodies: ['b8b113b8cb037fdaf8db2c27ea69668b27ef330b67ddc99785e71e7846a64b36', '09f5698871efb3e3a9ff8afb0b0d557898357ccb28acb3e427c9be1244383334'],
    s39WriterProfileCheck: { canonical: true, delta: {
      canonical_definitions_sha256: '582096a984908cc8914f3eacf0dc0bca428b6932ba89338a9f03f781bf714ac8',
      before_catalog_sha256: '26a9882667da320ae1f4f6d4f7b1d11305a929a02ab55c92d66a75cc05d5db18',
    } },
    // Capture 51156461620: owner in the staff role normalizer, OPS user management unchanged (20261222060000).
    s40Schema: captured51156461620Schema,
    s40ChangedList: [
      ['public', 'FUNCTION', 'gridex_staff_actor_permissions_v1(uuid, uuid, boolean)'],
      ['public', 'FUNCTION', 'gridex_staff_normalize_role_v1(text)'],
    ],
    s40Modified: [
      ['public', 'FUNCTION', 'gridex_staff_actor_permissions_v1(uuid, uuid, boolean)'],
      ['public', 'FUNCTION', 'gridex_staff_normalize_role_v1(text)'],
    ],
    s40Removed: [],
    s40WriterUnchanged: true,
    s40WriterProfileCheck: { canonical: true, delta: {} },
    s31WriterUnchanged: true,
    s31ProfileUnchanged: true,
    s27Schema: capturedApprovalSchema,
    s27ChangedList: [
      ['gridex_ediel_readiness', 'FUNCTION', 'source_scope(public.ediel_messages)'],
      ['public', 'FUNCTION', 'canonical_ediel_production_evidence_readiness(uuid)'],
      ['public', 'FUNCTION', 'ediel_record_scoped_capability_evidence_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text, text, uuid[], timestamp with time zone)'],
      ['public', 'FUNCTION', 'ediel_scoped_capability_readiness_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text)'],
    ],
    s27Modified: [
      ['gridex_ediel_readiness', 'FUNCTION', 'source_scope(public.ediel_messages)'],
      ['public', 'FUNCTION', 'canonical_ediel_production_evidence_readiness(uuid)'],
      ['public', 'FUNCTION', 'ediel_record_scoped_capability_evidence_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text, text, uuid[], timestamp with time zone)'],
      ['public', 'FUNCTION', 'ediel_scoped_capability_readiness_v1(uuid, uuid, uuid, text, text, text, text, uuid, text, text)'],
    ],
    s27WriterUnchanged: true,
    s27ProfileUnchanged: true,
    s26Schema: capturedE66SeparateSchema,
    s26ChangedList: [
      ['gridex_e66_intake', 'ACL', 'FUNCTION apply_separate_energy_v1(p_company uuid, p_environment text, p_mailbox uuid, p_source uuid, p_actor uuid, p_lease uuid, p_command jsonb)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION hold_separate_peak_v1(p_company uuid, p_environment text, p_mailbox uuid, p_source uuid, p_actor uuid, p_lease uuid, p_assessment uuid, p_tx text, p_energy text)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION is_separate_peak_v1(p_raw text, p_application text, p_tx text, p_energy text)'],
      ['gridex_e66_intake', 'CONSTRAINT', 'separate_energy_receipts separate_energy_receipts_normalized_id_key'],
      ['gridex_e66_intake', 'CONSTRAINT', 'separate_energy_receipts separate_energy_receipts_pkey'],
      ['gridex_e66_intake', 'CONSTRAINT', 'separate_energy_receipts separate_energy_receipts_value_id_key'],
      ['gridex_e66_intake', 'CONSTRAINT', 'separate_peak_holds separate_peak_holds_pkey'],
      ['gridex_e66_intake', 'FK CONSTRAINT', 'separate_energy_receipts separate_energy_receipts_source_id_fkey'],
      ['gridex_e66_intake', 'FK CONSTRAINT', 'separate_peak_holds separate_peak_holds_source_id_fkey'],
      ['gridex_e66_intake', 'FUNCTION', 'apply_separate_energy_v1(uuid, text, uuid, uuid, uuid, uuid, jsonb)'],
      ['gridex_e66_intake', 'FUNCTION', 'hold_separate_peak_v1(uuid, text, uuid, uuid, uuid, uuid, uuid, text, text)'],
      ['gridex_e66_intake', 'FUNCTION', 'is_separate_peak_v1(text, text, text, text)'],
      ['gridex_e66_intake', 'ROW SECURITY', 'separate_energy_receipts'],
      ['gridex_e66_intake', 'ROW SECURITY', 'separate_peak_holds'],
      ['gridex_e66_intake', 'TABLE', 'separate_energy_receipts'],
      ['gridex_e66_intake', 'TABLE', 'separate_peak_holds'],
      ['public', 'FUNCTION', 'gridex_commit_e66_qualification_v1(uuid, text, uuid, uuid, uuid, uuid, jsonb)'],
    ],
    s26Modified: [['public', 'FUNCTION', 'gridex_commit_e66_qualification_v1(uuid, text, uuid, uuid, uuid, uuid, jsonb)']],
    s26WriterUnchanged: true,
    s26ProfileUnchanged: true,
    s25Schema: capturedMixedWatchSchema,
    s25ChangedList: [
      ['public', 'FUNCTION', 'gridex_metering_daily_control_v1(uuid, date, date, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_metering_day_coverage_seconds_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone)'],
      ['public', 'FUNCTION', 'gridex_record_z04l_overdue_task_v1(uuid, uuid, timestamp with time zone, timestamp with time zone, text, text, date, text)'],
    ],
    s25Existing: true,
    s25WriterUnchanged: true,
    s25ProfileUnchanged: true,
    s24Schema: capturedWatchSupplySchema,
    s24ChangedList: [['public', 'FUNCTION', 'gridex_metering_daily_control_v1(uuid, date, date, timestamp with time zone)']],
    s24Existing: true,
    s24WriterUnchanged: true,
    s24ProfileUnchanged: true,
    s23Schema: capturedDirectionCoverageSchema,
    s23ChangedList: [['public', 'FUNCTION', 'gridex_metering_day_coverage_seconds_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone)']],
    s23Existing: true,
    s23WriterUnchanged: true,
    s23ProfileUnchanged: true,
    s22Schema: capturedK06Schema,
    s22ChangedList: [['public', 'FUNCTION', 'gridex_metering_daily_control_v1(uuid, date, date, timestamp with time zone)']],
    s22Existing: true,
    s22WriterUnchanged: true,
    s22ProfileUnchanged: true,
    s21Schema: capturedAckValiditySchema,
    s21WriterDefinitionsChanged: [['gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)']],
    s21WriterNamesAdded: [],
    s21WriterNamesRemoved: [],
    s21WriterProfile: false,
    s21WriterProfileCheck: { count: true, canonical: true, profile: { function_count: 259,
      canonical_definitions_sha256: '2b8d023e8137a35c58c7ffaa9aa6a84b7624396a3150144a414a7a033ecd53e7',
      baseline_observed_rows_sha256: '96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      before_catalog_sha256: '2bcc1d0a576aa5a32adefc7c81e26a65b334b154ba3e206b98216d6e2b16add5' } },
    // Capture 51200425407: Collection 1 of R44.5.6 changes the rule review, interruption review, CRL source and leading zero functions.
    s41Schema: captured51200425407Schema,
    s41ChangedList: [
      ['gridex_certificate_trust', 'FUNCTION', 'crl_sources_v1()'],
      ['gridex_certificate_trust', 'INDEX', 'crl_fetch_alarms_source_time'],
      ['public', 'ACL', 'FUNCTION gridex_ediel_source_decided_without_zero_rule_v1(p_source_message_id uuid, p_payload_sha256 text)'],
      ['public', 'FUNCTION', 'gridex_complaint_block_gaps_v1(uuid, uuid, uuid, uuid, date, text)'],
      ['public', 'FUNCTION', 'gridex_ediel_rule_review_record_v1(uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_ediel_source_decided_without_zero_rule_v1(uuid, text)'],
      ['public', 'FUNCTION', 'gridex_finish_e66_technical_rejection_v1(uuid, text, uuid, uuid, uuid, uuid, uuid)'],
    ],
    s41Modified: [
      ['gridex_certificate_trust', 'FUNCTION', 'crl_sources_v1()'],
      ['public', 'FUNCTION', 'gridex_complaint_block_gaps_v1(uuid, uuid, uuid, uuid, date, text)'],
      ['public', 'FUNCTION', 'gridex_ediel_rule_review_record_v1(uuid, uuid, jsonb)'],
      ['public', 'FUNCTION', 'gridex_finish_e66_technical_rejection_v1(uuid, text, uuid, uuid, uuid, uuid, uuid)'],
    ],
    s41Removed: [],
    s41WriterUnchanged: true,
    s41WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 51223054102: Z15C keep-closed and Z15 ending review functions.
    s42Schema: captured51223054102Schema,
    s42ChangedList: [
      ['gridex_received_sources', 'ACL', 'FUNCTION z15_ending_deviation_v1(p_message public.ediel_messages, p_permission_id uuid, p_own jsonb, p_busy boolean)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION z15_ending_review_v1()'],
      ['gridex_received_sources', 'ACL', 'FUNCTION z15c_agreed_erase_at_v1(p_company_id uuid, p_permission_id uuid, p_erase_at timestamp with time zone)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION z15c_handler_review_v1()'],
      ['gridex_received_sources', 'ACL', 'FUNCTION z15c_keep_closed_reason_v1(p_company_id uuid, p_permission_id uuid, p_point text, p_mode text, p_restored_sites jsonb, p_previous_state jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'apply_permission_group_v1(uuid, uuid, uuid, uuid, jsonb, uuid, jsonb, boolean)'],
      ['gridex_received_sources', 'FUNCTION', 'z15_ending_deviation_v1(public.ediel_messages, uuid, jsonb, boolean)'],
      ['gridex_received_sources', 'FUNCTION', 'z15_ending_review_v1()'],
      ['gridex_received_sources', 'FUNCTION', 'z15c_agreed_erase_at_v1(uuid, uuid, timestamp with time zone)'],
      ['gridex_received_sources', 'FUNCTION', 'z15c_handler_review_v1()'],
      ['gridex_received_sources', 'FUNCTION', 'z15c_keep_closed_reason_v1(uuid, uuid, text, text, jsonb, jsonb)'],
      ['gridex_received_sources', 'TRIGGER', 'permission_partition_receipts z15_ending_review_tg'],
      ['gridex_received_sources', 'TRIGGER', 'permission_partition_receipts z15c_handler_review_tg'],
    ],
    s42Modified: [
      ['gridex_received_sources', 'FUNCTION', 'apply_permission_group_v1(uuid, uuid, uuid, uuid, jsonb, uuid, jsonb, boolean)'],
    ],
    s42Removed: [],
    s42WriterUnchanged: true,
    s42WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 51225262559: protection classes, corrected billing underlay exits and the new-business gate.
    s43Schema: captured51225262559Schema,
    s43ChangedList: changed51225262559.changed,
    s43Modified: changed51225262559.modified,
    s43Removed: changed51225262559.removed,
    s43WriterUnchanged: true,
    s43WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 51534254639: the readable received Z02 (20261226300000).
    s44Schema: captured51534254639Schema,
    s44ChangedList: [
      ['gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'],
      ['gridex_ediel_duplicate_responses', 'FUNCTION', 'require_wire_v1(text, text, jsonb)'],
      ['gridex_ediel_inbound_context', 'FUNCTION', 'derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION z02_readable_wire_v1(p_raw text)'],
      ['gridex_received_sources', 'FUNCTION', 'append_prodat_validation_v2(uuid, text, uuid, text, text, text)'],
      ['gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_address_source_basis_v1(uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_core_wire_v1(text)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_readable_wire_v1(text)'],
      ['public', 'FUNCTION', 'gridex_gate_inbound_z02_required_payload()'],
      ['public', 'FUNCTION', 'gridex_record_prodat_object_validation_v1(uuid, text, uuid, text, uuid, text)'],
    ],
    s44Modified: [
      ['gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'],
      ['gridex_ediel_duplicate_responses', 'FUNCTION', 'require_wire_v1(text, text, jsonb)'],
      ['gridex_ediel_inbound_context', 'FUNCTION', 'derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'],
      ['gridex_received_sources', 'FUNCTION', 'append_prodat_validation_v2(uuid, text, uuid, text, text, text)'],
      ['gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_address_source_basis_v1(uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_core_wire_v1(text)'],
      ['public', 'FUNCTION', 'gridex_gate_inbound_z02_required_payload()'],
      ['public', 'FUNCTION', 'gridex_record_prodat_object_validation_v1(uuid, text, uuid, text, uuid, text)'],
    ],
    s44Removed: [],
    s44WriterNamesAdded: [['gridex_received_sources.z02_readable_wire_v1'], [], 260],
    s44WriterAclChanged: [['gridex_received_sources', 'ACL', 'FUNCTION z02_readable_wire_v1(p_raw text)']],
    s44WriterDefinitionsChanged: [
      ['gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'],
      ['gridex_ediel_duplicate_responses', 'FUNCTION', 'require_wire_v1(text, text, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_core_wire_v1(text)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_readable_wire_v1(text)'],
    ],
    // The preimage is projected row by row from DB01 run 51314022373, see the workflow profile.
    s44WriterProfileCheck: { canonical: true, delta: { function_count: 260,
      canonical_definitions_sha256: '779602c09d1c583c0293530afbcca5fbbf165135056d095c845e0b94caf4acc4',
      before_catalog_sha256: '58f1fb7d971817c32481252afb5d9d9088c6a054b304940d59b8e970ac4f5fbc',
    } },
    // Capture 51547749540: collection 5 (20261227000000, 20261227800000).
    s45Schema: captured51547749540Schema,
    s45ChangedList: changed51547749540.changed,
    s45Modified: changed51547749540.modified,
    s45Removed: changed51547749540.removed,
    s45WriterNamesAdded: [['gridex_received_sources.committed_supply_receptions_v1'], [], 261],
    s45WriterAclChanged: [['gridex_received_sources', 'ACL', 'FUNCTION committed_supply_receptions_v1(p_company_id uuid, p_message_id uuid)']],
    s45WriterDefinitionsChanged: [
      ['gridex_ediel_ack_guide', 'FUNCTION', 'require_before_prodat_scope_v1(public.ediel_messages)'],
      ['gridex_received_sources', 'FUNCTION', 'committed_supply_receptions_v1(uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'],
    ],
    // The preimage is projected row by row from DB01 run 51539573336, see the workflow profile.
    s45WriterProfileCheck: { canonical: true, delta: { function_count: 261,
      canonical_definitions_sha256: '221d1a00c8e7fb7ace7e106e4f08432dec76a6a115c54357da2beb8aa85165df',
      before_catalog_sha256: '331cf2be4bd728602dad4317901216416e77f7bbbb5fb52219935c2de8268dc6',
    } },
    // Capture 51556392815: collection 4 (20261226700000, 20261226800000, 20261227100000).
    s46Schema: captured51556392815Schema,
    s46ChangedList: changed51556392815.changed,
    s46Modified: changed51556392815.modified,
    s46Removed: changed51556392815.removed,
    s46WriterNamesAdded: [[
      'gridex_ai_processing.header_tenant_basis_v1',
      'gridex_brp_changes.registered_brp_v1',
      'gridex_brp_changes.registered_contract_brp_v1',
      'gridex_brp_changes.registered_ground_v1',
      'gridex_brp_changes.registered_point_direction_v1',
      'gridex_brp_changes.supply_network_v1',
      'gridex_brp_sources.new_supply_source_v1',
      'gridex_contract_source_intake.registered_v1',
      'gridex_supply_rescission.original_may_be_sent_v1',
      'gridex_supply_rescission.other_original_v1',
      'gridex_supply_rescission.registered_source_v1',
      'gridex_supply_rescission.send_day_block_v1',
      'gridex_supply_rescission.source_basis_v1',
      'gridex_supply_rescission.termination_blocks_v1',
      'public.gridex_rescission_bars_v1',
    ], [], 276],
    s46WriterAclChanged: [
      ['gridex_ai_processing', 'ACL', 'FUNCTION header_tenant_basis_v1(c uuid, env text, supplier_id text)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION registered_brp_v1(c uuid, env text, dso text, grid text, dir text, at timestamp with time zone)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION registered_contract_brp_v1(c uuid, ct uuid, env text, customer uuid, site uuid, point uuid, p_at timestamp with time zone)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION registered_ground_v1(c uuid, env text, grid text, dir text, at timestamp with time zone)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION registered_point_direction_v1(p_point public.metering_points, p_contract public.customer_contracts)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION supply_network_v1(c uuid, env text, network text, grid text)'],
      ['gridex_brp_sources', 'ACL', 'FUNCTION new_supply_source_v1(c uuid, ct uuid, actor uuid, phase text, env text, customer uuid, site uuid, point uuid, p_at timestamp with time zone)'],
      ['gridex_contract_source_intake', 'ACL', 'FUNCTION registered_v1(a gridex_contract_source_intake.artifacts)'],
      ['gridex_supply_rescission', 'ACL', 'FUNCTION original_may_be_sent_v1(o gridex_supply_rescission.outbound_operations, replaced boolean)'],
      ['gridex_supply_rescission', 'ACL', 'FUNCTION other_original_v1(a gridex_supply_rescission.artifacts)'],
      ['gridex_supply_rescission', 'ACL', 'FUNCTION registered_source_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'],
      ['gridex_supply_rescission', 'ACL', 'FUNCTION send_day_block_v1(a gridex_supply_rescission.artifacts, observed timestamp with time zone)'],
      ['gridex_supply_rescission', 'ACL', 'FUNCTION source_basis_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'],
      ['gridex_supply_rescission', 'ACL', 'FUNCTION termination_blocks_v1(a gridex_supply_rescission.artifacts)'],
      ['public', 'ACL', 'FUNCTION gridex_rescission_bars_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id uuid, p_day date, p_disconnection_requested boolean, p_disconnected_on date)'],
    ],
    s46WriterDefinitionsChanged: [
      ['gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'],
      ['gridex_ai_processing', 'FUNCTION', 'header_tenant_basis_v1(uuid, text, text)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_contract_brp_v1(uuid, uuid, text, uuid, uuid, uuid, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_point_direction_v1(public.metering_points, public.customer_contracts)'],
      ['gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'],
      ['gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'],
      ['gridex_brp_sources', 'FUNCTION', 'new_supply_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone)'],
      ['gridex_brp_sources', 'FUNCTION', 'registry_basis_v1(uuid, text, text, text, text, timestamp with time zone, uuid)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'receipt_v1(gridex_contract_source_intake.artifacts)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'registered_v1(gridex_contract_source_intake.artifacts)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'scope_v1(uuid, uuid, text, text)'],
      ['gridex_metering_method_changes', 'FUNCTION', 'contract_request_basis_v1(uuid, uuid, uuid, text, text)'],
      ['gridex_received_sources', 'FUNCTION', 'switch_brp_source_basis_v1(uuid, uuid, uuid, text)'],
      ['gridex_supply_rescission', 'FUNCTION', 'calendar_cutoff_v1(timestamp with time zone, timestamp with time zone)'],
      ['gridex_supply_rescission', 'FUNCTION', 'mandate_current_v1(uuid, uuid, boolean)'],
      ['gridex_supply_rescission', 'FUNCTION', 'original_may_be_sent_v1(gridex_supply_rescission.outbound_operations, boolean)'],
      ['gridex_supply_rescission', 'FUNCTION', 'other_original_v1(gridex_supply_rescission.artifacts)'],
      ['gridex_supply_rescission', 'FUNCTION', 'registered_source_v1(gridex_supply_rescission.artifacts, uuid)'],
      ['gridex_supply_rescission', 'FUNCTION', 'send_day_block_v1(gridex_supply_rescission.artifacts, timestamp with time zone)'],
      ['gridex_supply_rescission', 'FUNCTION', 'source_basis_v1(gridex_supply_rescission.artifacts, uuid)'],
      ['gridex_supply_rescission', 'FUNCTION', 'termination_blocks_v1(gridex_supply_rescission.artifacts)'],
      ['public', 'FUNCTION', 'gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date)'],
    ],
    // The preimage is projected row by row from DB01 run 51551455961, see the workflow profile.
    s46WriterProfileCheck: { canonical: true, delta: { function_count: 276,
      canonical_definitions_sha256: 'bc0b5f1a71ec36581f28542cd7ca43563100555db6f95925f5b1cc58fcc39643',
      before_catalog_sha256: 'e6f151b9d55b381fb6ffbdce09ee238441c97fa17e6d1518f99d42bca866f64a',
    } },
    // Capture 51578143885: collection 6 (20261227200000 to 20261231850000).
    s47Schema: captured51578143885Schema,
    s47ChangedList: changed51578143885.changed,
    s47Modified: changed51578143885.modified,
    s47Removed: changed51578143885.removed,
    s47WriterNamesAdded: [[
      'gridex_unattributed_intake.encoded_wire_view_v1',
      'gridex_unattributed_intake.own_party_v1',
      'gridex_unattributed_intake.same_org_number_v1',
      'public.gridex_normalize_org_number',
    ], [], 280],
    s47WriterAclChanged: [
      ['gridex_unattributed_intake', 'ACL', 'FUNCTION encoded_wire_view_v1(m public.inbound_email_messages, p_wire text)'],
      ['gridex_unattributed_intake', 'ACL', 'FUNCTION own_party_v1(p_ediel_id text)'],
      ['gridex_unattributed_intake', 'ACL', 'FUNCTION same_org_number_v1(p_left text, p_right text)'],
      ['public', 'ACL', 'FUNCTION gridex_normalize_org_number(p_value text)'],
    ],
    s47WriterDefinitionsChanged: [
      ['gridex_ediel_common_header', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_common_header', 'FUNCTION', 'require_current_scope_v1(jsonb)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'encoded_wire_view_v1(public.inbound_email_messages, text)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'own_party_v1(text)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'same_org_number_v1(text, text)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'],
      ['public', 'FUNCTION', 'gridex_normalize_org_number(text)'],
    ],
    // The preimage is projected row by row from DB01 run 51563979924, see the workflow profile.
    s47WriterProfileCheck: { canonical: true, delta: { function_count: 280,
      canonical_definitions_sha256: '8e89b8e0591b2c380a5c6a1aac6e4a7d9b604d56b06e3304999e272d3f37ff3a',
      baseline_observed_rows_sha256: 'bfaa31e0ad543884ee2ca58d6c97ee5282dd2edcd97bef906e0aa670e8b1bb6d',
      before_catalog_sha256: '21ade5a927806121f3dbce9668a57aa1904702894b1d348806b6108b57794d48',
    } },
    // Capture 51586895434: collection 7 (20261230000000 to 20261231870000).
    s48Schema: captured51586895434Schema,
    s48ChangedList: changed51586895434.changed,
    s48Modified: changed51586895434.modified,
    s48Removed: changed51586895434.removed,
    s48WriterNamesAndAclUnchanged: true,
    s48WriterDefinitionsChanged: [
      ['gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'claims_valid_v1(gridex_contract_source_intake.artifacts)'],
      ['gridex_received_sources', 'FUNCTION', 'committed_permission_effects_v1(uuid, uuid, integer[])'],
    ],
    s48WriterProfileCheck: { canonical: true, delta: {
      canonical_definitions_sha256: 'e8e23129e7bdbae73d6860d5ce527fa944051fd512361c7f0ee1ed9c8f9d01d2',
      before_catalog_sha256: 'f74600ddc73f7f7e56f5a477f2bb70d5f688b5a693f92d6f842aff60d9ee1b32',
    } },
    // Capture 51625818591: collection 8 (20261231880000 to 20270102100000).
    s49Schema: captured51625818591Schema,
    s49ChangedList: changed51625818591.changed,
    s49Modified: changed51625818591.modified,
    s49Removed: changed51625818591.removed,
    s49WriterUnchanged: true,
    s49WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 51641968002: Two function bodies outside the reviewed closures changed: the waiting queue claim and the rejected sender reading..
    s50Schema: captured51641968002Schema,
    s50ChangedList: [
      ['gridex_ediel_readiness', 'FUNCTION', 'aperak_rejects_sender_v1(text)'],
      ['public', 'FUNCTION', 'gridex_claim_waiting_new_business_v1(integer)'],
    ],
    s50Modified: [
      ['gridex_ediel_readiness', 'FUNCTION', 'aperak_rejects_sender_v1(text)'],
      ['public', 'FUNCTION', 'gridex_claim_waiting_new_business_v1(integer)'],
    ],
    s50Removed: [],
    s50WriterUnchanged: true,
    s50WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 51641992666: collection 9 (20270102200000 to 20270102213000).
    s51Schema: captured51641992666Schema,
    s51ChangedList: changed51641992666.changed,
    s51Modified: changed51641992666.modified,
    s51Removed: changed51641992666.removed,
    s51WriterNamesAdded: [['gridex_ediel_technical_ack.reply_family_v1', 'gridex_ediel_technical_ack.reply_reference_matches_v1', 'gridex_ediel_technical_ack.reply_route_current_v1'], [], 283],
    s51WriterAclChanged: [
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_family_v1(p_message_family text, p_application text)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_reference_matches_v1(p public.ediel_route_profiles, p_address text, p_application text, p_source_family text)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_route_current_v1(p public.ediel_route_profiles, p_address text)'],
    ],
    s51WriterDefinitionsChanged: [
      ['gridex_ediel_technical_ack', 'FUNCTION', 'reply_family_v1(text, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'reply_reference_matches_v1(public.ediel_route_profiles, text, text, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'],
    ],
    // The preimage is projected row by row from the 279 rows pinned for 1017ed72, see the workflow profile.
    s51WriterProfileCheck: { canonical: true, delta: { function_count: 283,
      canonical_definitions_sha256: '3b2d8e0116202f3c3233caea6ea4f40678e22bf2a5d55802b505d637f9215f1f',
      before_catalog_sha256: '1b72818b9514f4380d2a58fc4d0973054f7fa1a0467e31a16422f430b2aa59b4',
    } },
    // Capture 51672469814: Collection 9 with the tenant lifecycle guards for every role.
    s52Schema: captured51672469814Schema,
    s52ChangedList: [
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_delete_guard'],
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_insert_guard'],
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_select_guard'],
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_update_guard'],
      ['public', 'POLICY', 'manual_email_outbox tenant_lifecycle_anon_deny_guard'],
    ],
    s52Modified: [
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_delete_guard'],
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_insert_guard'],
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_select_guard'],
      ['public', 'POLICY', 'ediel_outbox tenant_lifecycle_update_guard'],
    ],
    s52Removed: [
      ['public', 'POLICY', 'manual_email_outbox tenant_lifecycle_anon_deny_guard'],
    ],
    s52WriterUnchanged: true,
    s52WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 51711458254: collections 10 and 11 (20261229000000 to 20270120540091).
    s53Schema: captured51711458254Schema,
    s53ChangedList: changed51711458254.changed,
    s53Modified: changed51711458254.modified,
    s53Removed: changed51711458254.removed,
    s53WriterNamesAdded: [[
      'gridex_ack_authority.prodat_physical_scope_key_v1',
      'gridex_ack_authority.prodat_physical_source_objects_v1',
      'gridex_bilateral_prodat.guide_applies_v1',
      'gridex_bilateral_prodat.own_z05lk_v1',
      'gridex_bilateral_prodat.start_h_approved_v1',
      'gridex_bilateral_prodat.start_h_recorded_v1',
      'gridex_bilateral_prodat.start_h_source_v1',
      'gridex_business_expectations.close_rejected_z01_request_v1',
      'gridex_business_expectations.z01_object_refusal_v1',
      'gridex_ediel_header_negative_birth.application_actor_role_v1',
      'gridex_ediel_header_negative_birth.application_process_v1',
      'gridex_ediel_responses.agent_at_receipt_v1',
      'gridex_ediel_rules.current_edition',
      'gridex_ediel_rules.param',
      'gridex_ediel_source_rules.prodat_send_edition_v1',
      'gridex_ediel_technical_ack.test_system_reply_route_v1',
      'gridex_received_sources.prodat_edition_received_v1',
      'gridex_regulated_supply.received_ground_current_v1',
      'gridex_regulated_supply.received_object_hash_v1',
      'gridex_unattributed_intake.claim_key_v1',
      'gridex_unattributed_intake.is_repeated_v1',
      'public.gridex_normalize_metering_point_id',
    ], [], 305],
    s53WriterAclChanged: [
      ['gridex_ack_authority', 'ACL', 'FUNCTION prodat_physical_scope_key_v1(source_id uuid, line_index integer, li text)'],
      ['gridex_ack_authority', 'ACL', 'FUNCTION prodat_physical_source_objects_v1(raw text)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION guide_applies_v1(p_version text, p_revision text, p_day date)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION own_z05lk_v1(m public.ediel_messages, own jsonb, recorded boolean)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_approved_v1(a gridex_bilateral_prodat.artifacts, r gridex_bilateral_prodat.reviews, p_open boolean)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_recorded_v1(p_profile uuid, p_company_id uuid)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_source_v1(p_decision gridex_bilateral_prodat.start_h_decisions)'],
      ['gridex_business_expectations', 'ACL', 'FUNCTION close_rejected_z01_request_v1(p_company uuid, p_environment text, p_source uuid, p_ack uuid, p_rejected jsonb)'],
      ['gridex_business_expectations', 'ACL', 'FUNCTION z01_object_refusal_v1(p_company uuid, p_environment text, p_source uuid, p_source_hash text, p_line_index integer)'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION application_actor_role_v1(p_process jsonb)'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION application_process_v1(p_code text, p_reason text)'],
      ['gridex_ediel_responses', 'ACL', 'FUNCTION agent_at_receipt_v1(p_evidence jsonb)'],
      ['gridex_ediel_rules', 'ACL', 'FUNCTION current_edition()'],
      ['gridex_ediel_rules', 'ACL', 'FUNCTION param(p_rule_id text, p_key text, p_at timestamp with time zone)'],
      ['gridex_ediel_source_rules', 'ACL', 'FUNCTION prodat_send_edition_v1(p_day date)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION test_system_reply_route_v1(p public.ediel_route_profiles, p_address text)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION prodat_edition_received_v1(p_message_type jsonb, p_known jsonb, p_interchange_date text)'],
      ['gridex_regulated_supply', 'ACL', 'FUNCTION received_ground_current_v1(ground uuid, company uuid, point uuid, effective timestamp with time zone)'],
      ['gridex_regulated_supply', 'ACL', 'FUNCTION received_object_hash_v1(message uuid, source_hash text, own jsonb)'],
      ['gridex_unattributed_intake', 'ACL', 'FUNCTION claim_key_v1(p_source uuid, p_key text)'],
      ['gridex_unattributed_intake', 'ACL', 'FUNCTION is_repeated_v1(p_source uuid)'],
      ['public', 'ACL', 'FUNCTION gridex_normalize_metering_point_id(p_value text)'],
    ],
    s53WriterDefinitionsChanged: [
      ['gridex_ack_authority', 'FUNCTION', 'prodat_physical_scope_key_v1(uuid, integer, text)'],
      ['gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_objects_v1(text)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'ground_current_v1(uuid, uuid, timestamp with time zone)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'guide_applies_v1(text, text, date)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'own_z05lk_v1(public.ediel_messages, jsonb, boolean)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'recorded_closure_end_current_v1(uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'recorded_profile_authority_v1(uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'start_h_approved_v1(gridex_bilateral_prodat.artifacts, gridex_bilateral_prodat.reviews, boolean)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'start_h_recorded_v1(uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'start_h_source_v1(gridex_bilateral_prodat.start_h_decisions)'],
      ['gridex_business_expectations', 'FUNCTION', 'close_rejected_z01_request_v1(uuid, text, uuid, uuid, jsonb)'],
      ['gridex_business_expectations', 'FUNCTION', 'reconcile_before_supply_rescission_v1(uuid)'],
      ['gridex_business_expectations', 'FUNCTION', 'z01_object_refusal_v1(uuid, text, uuid, text, integer)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'application_actor_role_v1(jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'application_process_v1(text, text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_v1(text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_application_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'require_fresh_reply_process_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'source_wire_v1(public.ediel_messages)'],
      ['gridex_ediel_responses', 'FUNCTION', 'agent_at_receipt_v1(jsonb)'],
      ['gridex_ediel_rules', 'FUNCTION', 'current_edition()'],
      ['gridex_ediel_rules', 'FUNCTION', 'param(text, text, timestamp with time zone)'],
      ['gridex_ediel_source_rules', 'FUNCTION', 'prodat_send_edition_v1(date)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'require_current_endpoint_v1(jsonb)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'test_system_reply_route_v1(public.ediel_route_profiles, text)'],
      ['gridex_received_sources', 'FUNCTION', 'prodat_edition_received_v1(jsonb, jsonb, text)'],
      ['gridex_regulated_supply', 'FUNCTION', 'ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'],
      ['gridex_regulated_supply', 'FUNCTION', 'received_ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'],
      ['gridex_regulated_supply', 'FUNCTION', 'received_object_hash_v1(uuid, text, jsonb)'],
      ['gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'claim_key_v1(uuid, text)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'is_repeated_v1(uuid)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'],
      ['public', 'FUNCTION', 'gridex_normalize_metering_point_id(text)'],
    ],
    // The preimage is projected row by row from the 282 rows of the preceding profile and the rows which BASE56 has, see the workflow profile.
    s53WriterProfileCheck: { canonical: true, delta: { function_count: 305,
      canonical_definitions_sha256: 'ccee7bdb1f5e9f5d4f2f170efd06d5edd0277aed8a691a39da30348139d9e4b9',
      baseline_observed_rows_sha256: '4f1b1d1d69184e78d4fe7154e21823ff22c85bc4605e416587ae93deef87d67a',
      before_catalog_sha256: '953b022a4bced4643da237a433f151ae32517f8bd1e2e18c24b6298874b6ddb5',
    } },
    // Capture 51717850457: collection 12 (20270120500000 to 20270120596000).
    s54Schema: captured51717850457Schema,
    s54ChangedList: changed51717850457.changed,
    s54Modified: changed51717850457.modified,
    s54Removed: changed51717850457.removed,
    s54WriterNamesAdded: [[
      'gridex_ack_authority.prodat_envelope_edition_v1',
      'gridex_ack_authority.prodat_original_edition_v1',
      'gridex_ediel_header_negative_birth.reply_profile_v1',
      'gridex_ediel_header_negative_birth.same_decision_v1',
      'gridex_received_sources.lock_period_switch_v1',
      'gridex_received_sources.received_prodat_spacing_v1',
      'gridex_received_sources.technical_prodat_spacing_v1',
    ], ['gridex_bilateral_prodat.guide_applies_v1'], 311],
    s54WriterAclChanged: [
      ['gridex_ack_authority', 'ACL', 'FUNCTION prodat_envelope_edition_v1(tokens jsonb, family text)'],
      ['gridex_ack_authority', 'ACL', 'FUNCTION prodat_original_edition_v1(raw text, family text)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION guide_applies_v1(p_version text, p_revision text, p_day date)'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION reply_profile_v1(m public.ediel_messages, profile jsonb)'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION same_decision_v1(m public.ediel_messages, old_id uuid, old_hash text)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION lock_period_switch_v1(p_company uuid, p_period uuid, p_contract uuid)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION received_prodat_spacing_v1(source_text text)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION technical_prodat_spacing_v1(source_text text)'],
    ],
    s54WriterDefinitionsChanged: [
      ['gridex_ack_authority', 'FUNCTION', 'prodat_envelope_edition_v1(jsonb, text)'],
      ['gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'],
      ['gridex_ack_authority', 'FUNCTION', 'source_match_v1(jsonb, jsonb)'],
      ['gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'],
      ['gridex_bilateral_customer_sources', 'FUNCTION', 'classified_source_claims_wallclock_v1(uuid, uuid, uuid, uuid, uuid)'],
      ['gridex_bilateral_customer_sources', 'FUNCTION', 'source_claims_v1(uuid, uuid, uuid, uuid, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'current_v1(uuid, text, uuid)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v2(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_wire_responses_v1(text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'require_prodat_scope_v1(public.ediel_messages)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_profile_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'same_decision_v1(public.ediel_messages, uuid, text)'],
      ['gridex_received_sources', 'FUNCTION', 'committed_permission_effects_v1(uuid, uuid, integer[])'],
      ['gridex_received_sources', 'FUNCTION', 'lock_period_switch_v1(uuid, uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'],
      ['gridex_received_sources', 'FUNCTION', 'received_prodat_spacing_v1(text)'],
      ['gridex_received_sources', 'FUNCTION', 'supply_wire_for_scope_v1(text, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'technical_prodat_spacing_v1(text)'],
      ['gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'],
      ['gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'],
    ],
    // The preimage is projected row by row from the 304 observed rows of the preceding profile, see the workflow profile.
    s54WriterProfileCheck: { canonical: true, delta: { function_count: 311,
      canonical_definitions_sha256: '77293cc378769e58631fac7a66c94322b895b3c7db4cb787c2e8ed9772abb673',
      before_catalog_sha256: '23c40ea654a7b8c9b7842168365c3ba5479c7f2b006f275b499da98969d939c1',
    } },
    // Capture 51791206983: collection 13 (20270120593001 to 20270120631001).
    s55Schema: captured51791206983Schema,
    s55ChangedList: changed51791206983.changed,
    s55Modified: changed51791206983.modified,
    s55Removed: changed51791206983.removed,
    s55WriterNamesAdded: [[
      'gridex_bilateral_prodat.start_h_replacement_v1',
      'gridex_bilateral_prodat.unsent_start_h_v1',
      'gridex_ediel_ack_guide.answer_groups_v1',
      'gridex_ediel_ack_guide.object_names_v1',
      'gridex_ediel_ack_guide.objects_by_v1',
      'gridex_ediel_header_negative_birth.first_subtype_group_v1',
      'gridex_ediel_technical_ack.envelope_segments_v1',
      'gridex_received_sources.supply_wire_from_segments_v1',
      'gridex_received_sources.supply_wires_for_scopes_v1',
      'gridex_utilts_binding.prepared_reading_v1',
      'gridex_utilts_binding.readings_key_v1',
      'gridex_utilts_binding.wire_tokens_by_split_v1',
    ], [], 323],
    s55WriterAclChanged: [
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_replacement_v1(s public.supplier_switch_requests, env text, actor uuid, li text, intent_id uuid)'],
      ['gridex_bilateral_prodat', 'ACL', 'FUNCTION unsent_start_h_v1(s public.supplier_switch_requests, env text)'],
      ['gridex_ediel_ack_guide', 'ACL', 'FUNCTION answer_groups_v1(tokens jsonb)'],
      ['gridex_ediel_ack_guide', 'ACL', 'FUNCTION object_names_v1(objects jsonb)'],
      ['gridex_ediel_ack_guide', 'ACL', 'FUNCTION objects_by_v1(objects jsonb, field text)'],
      ['gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION first_subtype_group_v1(t jsonb, objects jsonb)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION envelope_segments_v1(p_body text, release_char text, terminator text)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION supply_wire_from_segments_v1(tokens jsonb, scope jsonb)'],
      ['gridex_received_sources', 'ACL', 'FUNCTION supply_wires_for_scopes_v1(raw text, objects jsonb)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION prepared_reading_v1(p_reader text, p_content text)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION readings_key_v1(VARIADIC p_parts text[])'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION wire_tokens_by_split_v1(p_body text, component_sep text, data_sep text, release_char text, terminator text, max_segments integer, max_lines integer)'],
    ],
    s55WriterDefinitionsChanged: [
      ['gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'outbound_capability_v1(uuid, uuid, text, text)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'start_h_replacement_v1(public.supplier_switch_requests, text, uuid, text, uuid)'],
      ['gridex_bilateral_prodat', 'FUNCTION', 'unsent_start_h_v1(public.supplier_switch_requests, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'answer_groups_v1(jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'bound_prodat_response_before_domain_effects_v1(public.ediel_messages, public.ediel_messages)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'object_names_v1(jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'objects_by_v1(jsonb, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v2(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'prodat_wire_responses_v1(text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'require_prodat_scope_v1(public.ediel_messages)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'first_subtype_group_v1(jsonb, jsonb)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'envelope_segments_v1(text, text, text)'],
      ['gridex_received_sources', 'FUNCTION', 'committed_supply_effects_v1(uuid, uuid, integer[])'],
      ['gridex_received_sources', 'FUNCTION', 'committed_supply_receptions_v1(uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'normal_switch_wire_v1(text)'],
      ['gridex_received_sources', 'FUNCTION', 'open_object_selection_snapshot(uuid, text, timestamp with time zone)'],
      ['gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'],
      ['gridex_received_sources', 'FUNCTION', 'supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)'],
      ['gridex_received_sources', 'FUNCTION', 'supply_wire_from_segments_v1(jsonb, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'supply_wire_v1(text)'],
      ['gridex_received_sources', 'FUNCTION', 'supply_wires_for_scopes_v1(text, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'validate_prodat_application_v1(text, jsonb, jsonb, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'],
      ['gridex_received_sources', 'FUNCTION', 'wire_tokens_bounded_v1(text, integer)'],
      ['gridex_received_sources', 'FUNCTION', 'z02_readable_wire_v1(text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'prepared_reading_v1(text, text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'readings_key_v1(text[])'],
      ['gridex_utilts_binding', 'FUNCTION', 'wire_tokens_by_split_v1(text, text, text, text, text, integer, integer)'],
      ['gridex_utilts_binding', 'FUNCTION', 'wire_tokens_v1(text)'],
    ],
    // The preimage is projected row by row from the 310 observed rows of the preceding profile, see the workflow profile.
    s55WriterProfileCheck: { canonical: true, delta: { function_count: 323,
      canonical_definitions_sha256: '43a630a08cd232bce9a91ebaefad2ff4eb5bb76aa01c9a1e785d6ccb8da560db',
      before_catalog_sha256: 'e4adb1522b74bbd09d732b78014c8ab04b209bfff4bb01a64ee6d75323ba3ef8',
    } },
    // Capture 51807160921: collection 14 (20270120632001 to 20270120640001).
    s56Schema: captured51807160921Schema,
    s56ChangedList: changed51807160921.changed,
    s56Modified: changed51807160921.modified,
    s56Removed: changed51807160921.removed,
    s56WriterNamesAdded: [[
      'gridex_contract_archive.imported_pdf_record_v1',
    ], [], 324],
    s56WriterAclChanged: [
      ['gridex_contract_archive', 'ACL', 'FUNCTION imported_pdf_record_v1(r jsonb)'],
    ],
    s56WriterDefinitionsChanged: [
      ['gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
      ['gridex_contract_archive', 'FUNCTION', 'imported_pdf_record_v1(jsonb)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'scope_v1(uuid, uuid, text, text)'],
      ['gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'],
    ],
    // The preimage is projected row by row from the 322 observed rows of the preceding profile, see the workflow profile.
    s56WriterProfileCheck: { canonical: true, delta: { function_count: 324,
      canonical_definitions_sha256: '6dd6c08a5f663b173529b48aaf6fece18ebca5e47e07d6017cab45d5c5994b95',
      before_catalog_sha256: '925b1b88935c2dec2f53ec7a2e4887cfba2d4774bcfb77e330666c559230fbd9',
    } },
    // Capture 52036754023: collection 15 (20270120641001 to 20270120679071).
    s57Schema: captured52036754023Schema,
    s57ChangedList: changed52036754023.changed,
    s57Modified: changed52036754023.modified,
    s57Removed: changed52036754023.removed,
    s57WriterNamesAdded: [[
      'gridex_business_expectations.reanchor_after_resend_v1',
      'gridex_e66_intake.decided_rejection_facet_v1',
      'gridex_ediel_ack_guide.original_parties_v1',
      'gridex_ediel_technical_ack.answering_mailbox_v1',
      'gridex_ediel_technical_ack.contrl_route_without_reference_v1',
      'gridex_ediel_technical_ack.file_mail_v1',
      'gridex_ediel_transport.confirmed_missing_at_v1',
      'gridex_ediel_transport.current_receipts_v1',
      'gridex_ediel_transport.resend_pending_v1',
      'gridex_method_expectations.reanchor_after_resend_v1',
      'gridex_unattributed_intake.repeats_file_v1',
      'gridex_utilts_binding.reader_version_v1',
      'gridex_utilts_binding.remember_reading_v1',
      'gridex_utilts_binding.source_hash_v1',
    ], [], 338],
    s57WriterAclChanged: [
      ['gridex_business_expectations', 'ACL', 'FUNCTION reanchor_after_resend_v1(p_message public.ediel_messages, p_expectation_id uuid)'],
      ['gridex_e66_intake', 'ACL', 'FUNCTION decided_rejection_facet_v1(p_source public.ediel_messages, p_wire jsonb)'],
      ['gridex_ediel_ack_guide', 'ACL', 'FUNCTION original_parties_v1(p_raw text)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION answering_mailbox_v1(p_mail uuid, p_company uuid, p_environment text, p_original_address text, p_current_address text)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION contrl_route_without_reference_v1(p public.ediel_route_profiles, p_application text, p_source_family text)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION file_mail_v1(p_mail uuid)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION confirmed_missing_at_v1(p_company_id uuid, p_message_id uuid)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION current_receipts_v1(p_company_id uuid, p_message_id uuid, p_receipts jsonb)'],
      ['gridex_ediel_transport', 'ACL', 'FUNCTION resend_pending_v1(p_company_id uuid, p_message_id uuid)'],
      ['gridex_method_expectations', 'ACL', 'FUNCTION reanchor_after_resend_v1(p_message public.ediel_messages, p_binding gridex_method_expectations.bindings)'],
      ['gridex_unattributed_intake', 'ACL', 'FUNCTION repeats_file_v1(p_match_payload jsonb, p_raw_payload text)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION reader_version_v1()'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION remember_reading_v1(p_reader text, p_key text, p_reading jsonb)'],
      ['gridex_utilts_binding', 'ACL', 'FUNCTION source_hash_v1(p_source uuid, p_raw text)'],
    ],
    s57WriterDefinitionsChanged: [
      ['gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'],
      ['gridex_business_expectations', 'FUNCTION', 'mutate_v1(jsonb)'],
      ['gridex_business_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, uuid)'],
      ['gridex_e66_intake', 'FUNCTION', 'decided_rejection_facet_v1(public.ediel_messages, jsonb)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'original_parties_v1(text)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'],
      ['gridex_ediel_outbound_owner', 'FUNCTION', 'require_utilts_err_source_v1(public.ediel_messages, boolean)'],
      ['gridex_ediel_source_rules', 'FUNCTION', 'require_v1(uuid, uuid)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'answering_mailbox_v1(uuid, uuid, text, text, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'contrl_route_without_reference_v1(public.ediel_route_profiles, text, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'file_mail_v1(uuid)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'],
      ['gridex_ediel_transport', 'FUNCTION', 'accepted_source_projection_current_v1(public.ediel_messages)'],
      ['gridex_ediel_transport', 'FUNCTION', 'confirmed_missing_at_v1(uuid, uuid)'],
      ['gridex_ediel_transport', 'FUNCTION', 'current_receipts_v1(uuid, uuid, jsonb)'],
      ['gridex_ediel_transport', 'FUNCTION', 'resend_pending_v1(uuid, uuid)'],
      ['gridex_method_expectations', 'FUNCTION', 'mutate_before_requested_method_original_v1(jsonb)'],
      ['gridex_method_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings)'],
      ['gridex_method_expectations', 'FUNCTION', 'reconcile_v1(uuid, uuid)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'repeats_file_v1(jsonb, text)'],
      ['gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'],
      ['gridex_utilts_binding', 'FUNCTION', 'prepared_reading_v1(text, text)'],
      ['gridex_utilts_binding', 'FUNCTION', 'reader_version_v1()'],
      ['gridex_utilts_binding', 'FUNCTION', 'readings_key_v1(text[])'],
      ['gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)'],
      ['gridex_utilts_binding', 'FUNCTION', 'source_hash_v1(uuid, text)'],
      ['public', 'FUNCTION', 'gridex_ediel_accepted_transport_projection_v1(uuid, text, uuid, uuid)'],
    ],
    // The preimage is projected row by row from the 323 observed rows of the preceding profile, see the workflow profile.
    s57WriterProfileCheck: { canonical: true, delta: { function_count: 338,
      canonical_definitions_sha256: 'b504129935a68964f95af2a049f4a68643e06f24cd8ac99f806790bc63c46529',
      before_catalog_sha256: '9ab38c23004cf8c24be81c5e510278b4e77151d4d8a5711a4c8f2af6493e9446',
    } },
    // Capture 52077850103: Enforce the existing address version on facility replies.
    s58Schema: captured52077850103Schema,
    s58ChangedList: [
      ['public', 'ACL', 'FUNCTION gridex_check_facility_reply_address_v1()'],
      ['public', 'FUNCTION', 'gridex_check_facility_reply_address_v1()'],
      ['public', 'TRIGGER', 'grid_owner_information_requests gridex_facility_reply_address_before_write'],
    ],
    s58Modified: [],
    s58Removed: [],
    s58WriterUnchanged: true,
    s58WriterProfileCheck: { canonical: true, delta: {} },
    s59Schema: captured52190356851Schema,
    s59ChangedList: changed52190356851.changed,
    s59Modified: changed52190356851.modified,
    s59Removed: changed52190356851.removed,
    s59WriterUnchanged: true,
    s59WriterProfileCheck: { canonical: true, delta: {} },
    s60Schema: captured52201621635Schema,
    s60ChangedList: changed52201621635.changed,
    s60Modified: changed52201621635.modified,
    s60Removed: changed52201621635.removed,
    s60WriterUnchanged: true,
    s60WriterProfileCheck: { canonical: true, delta: {} },
    s61Schema: captured52358759823Schema,
    s61ChangedList: changed52358759823.changed,
    s61Modified: changed52358759823.modified,
    s61Removed: changed52358759823.removed,
    s61WriterUnchanged: true,
    s61WriterProfileCheck: { canonical: true, delta: {} },
    s62Schema: captured52636457940Schema,
    s62ChangedList: changed52636457940.changed,
    s62Modified: changed52636457940.modified,
    s62Removed: changed52636457940.removed,
    s62WriterUnchanged: true,
    s62WriterProfileCheck: { canonical: true, delta: {} },
    s63Schema: captured52643390486Schema,
    s63ChangedList: changed52643390486.changed,
    s63Modified: changed52643390486.modified,
    s63Removed: changed52643390486.removed,
    s63WriterUnchanged: true,
    s63WriterProfileCheck: { canonical: true, delta: {} },
    s64Schema: captured52795150073Schema,
    s64ChangedList: changed52795150073.changed,
    s64Modified: changed52795150073.modified,
    s64Removed: changed52795150073.removed,
    s64WriterUnchanged: true,
    s64WriterProfileCheck: { canonical: true, delta: {} },
    s65Schema: captured52837121660Schema,
    s65ChangedList: changed52837121660.changed,
    s65Modified: changed52837121660.modified,
    s65Removed: changed52837121660.removed,
    s65WriterUnchanged: true,
    s65WriterProfileCheck: { canonical: true, delta: {} },
    s66Schema: captured52844561775Schema,
    s66ChangedList: changed52844561775.changed,
    s66Modified: changed52844561775.modified,
    s66Removed: changed52844561775.removed,
    s66WriterUnchanged: true,
    s66WriterProfileCheck: { canonical: true, delta: {} },
    s67Schema: captured52938920582Schema,
    s67ChangedList: changed52938920582.changed,
    s67Modified: changed52938920582.modified,
    s67Removed: changed52938920582.removed,
    s67WriterUnchanged: true,
    s67WriterProfileCheck: { canonical: true, delta: {} },
    s68Schema: captured52965694655Schema,
    s68ChangedList: changed52965694655.changed,
    s68Modified: changed52965694655.modified,
    s68Removed: changed52965694655.removed,
    s68WriterUnchanged: true,
    s68WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 53028084590: collection 16 (20270120679278 to 20270120680052).
    s69Schema: captured53028084590Schema,
    s69ChangedList: changed53028084590.changed,
    s69Modified: changed53028084590.modified,
    s69Removed: changed53028084590.removed,
    s69WriterNamesAdded: [[
      'gridex_brp_changes.match_national_source_v1',
      'gridex_brp_changes.national_ground_v1',
      'gridex_brp_changes.registered_market_actor_v1',
      'gridex_brp_changes.supply_registry_basis_v1',
      'gridex_contract_source_intake.bound_v1',
      'gridex_contract_source_intake.check_v1',
      'gridex_contract_source_intake.facts_v1',
      'gridex_contract_source_intake.single_gap_v1',
      'gridex_network_registry_sources.network_content_v1',
      'gridex_protected_customers.is_protected_v1',
      'gridex_protected_customers.person_v1',
      'public.gridex_luhn_valid',
    ], [], 350],
    s69WriterAclChanged: [
      ['gridex_brp_changes', 'ACL', 'FUNCTION match_national_source_v1(c uuid, env text, point uuid, ct uuid, period uuid, p_at timestamp with time zone, source jsonb)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION national_ground_v1(g gridex_brp_changes.registry_grounds, grid text, at timestamp with time zone)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION registered_market_actor_v1(p_ediel_id text, p_role text)'],
      ['gridex_brp_changes', 'ACL', 'FUNCTION supply_registry_basis_v1(c uuid, env text, point uuid, period uuid, network text, grid text, brp text, p_at timestamp with time zone)'],
      ['gridex_contract_source_intake', 'ACL', 'FUNCTION bound_v1(ct public.customer_contracts, method text)'],
      ['gridex_contract_source_intake', 'ACL', 'FUNCTION check_v1(ct public.customer_contracts, facts jsonb)'],
      ['gridex_contract_source_intake', 'ACL', 'FUNCTION facts_v1(ct public.customer_contracts)'],
      ['gridex_contract_source_intake', 'ACL', 'FUNCTION single_gap_v1(a gridex_contract_source_intake.artifacts)'],
      ['gridex_network_registry_sources', 'ACL', 'FUNCTION network_content_v1(network_id uuid, identifier_id uuid, role_id uuid, p jsonb)'],
      ['gridex_protected_customers', 'ACL', 'FUNCTION is_protected_v1(p_company_id uuid, p_customer_id uuid)'],
      ['gridex_protected_customers', 'ACL', 'FUNCTION person_v1(p_flagged boolean)'],
      ['public', 'ACL', 'FUNCTION gridex_luhn_valid(p_value text)'],
    ],
    s69WriterDefinitionsChanged: [
      ['gridex_brp_changes', 'FUNCTION', 'match_national_source_v1(uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb)'],
      ['gridex_brp_changes', 'FUNCTION', 'national_ground_v1(gridex_brp_changes.registry_grounds, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_market_actor_v1(text, text)'],
      ['gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'],
      ['gridex_brp_changes', 'FUNCTION', 'supply_registry_basis_v1(uuid, text, uuid, uuid, text, text, text, timestamp with time zone)'],
      ['gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'],
      ['gridex_brp_sources', 'FUNCTION', 'candidate_v1(jsonb, timestamp with time zone, uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb, uuid)'],
      ['gridex_brp_sources', 'FUNCTION', 'registry_basis_v1(uuid, text, text, text, text, timestamp with time zone, uuid)'],
      ['gridex_brp_sources', 'FUNCTION', 'require_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone, uuid)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'bound_v1(public.customer_contracts, text)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'check_v1(public.customer_contracts, jsonb)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'current_v1(uuid, text, uuid)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'facts_v1(public.customer_contracts)'],
      ['gridex_contract_source_intake', 'FUNCTION', 'single_gap_v1(gridex_contract_source_intake.artifacts)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'],
      ['gridex_ediel_header_negative_birth', 'FUNCTION', 'is_bound_v1(public.ediel_messages, boolean)'],
      ['gridex_network_registry_sources', 'FUNCTION', 'claims_v1(uuid, jsonb)'],
      ['gridex_network_registry_sources', 'FUNCTION', 'network_content_v1(uuid, uuid, uuid, jsonb)'],
      ['gridex_protected_customers', 'FUNCTION', 'is_protected_v1(uuid, uuid)'],
      ['gridex_protected_customers', 'FUNCTION', 'person_v1(boolean)'],
      ['public', 'FUNCTION', 'gridex_luhn_valid(text)'],
    ],
    // The preimage is projected row by row from the 337 observed rows of the preceding profile, see the workflow profile.
    s69WriterProfileCheck: { canonical: true, delta: { function_count: 350,
      canonical_definitions_sha256: 'bd4a99f7a296ba65651a90743fc4cad56a5e0b0358221da9dfd1f8e680877ddd',
      baseline_observed_rows_sha256: '661f2a8fa789b69f6fd6c5d0a9da07417bf7c1bb714b545de5b51da764ff4c47',
      before_catalog_sha256: '74e8d049c8e0547f67ca02fd9e38aa71075793023dc57d6044a9089533170ada',
    } },
    // Capture 53133552161: collection 17 (20270120680220 to 20270120680627).
    s70Schema: captured53133552161Schema,
    s70ChangedList: changed53133552161.changed,
    s70Modified: changed53133552161.modified,
    s70Removed: changed53133552161.removed,
    s70WriterNamesAdded: [[
      'gridex_billing_source.ordinary_ended_supply_v1',
      'gridex_ediel_technical_ack.mirror_prodat_subaddress_v1',
    ], [], 352],
    s70WriterAclChanged: [
      ['gridex_billing_source', 'ACL', 'FUNCTION ordinary_ended_supply_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamp with time zone, end_at timestamp with time zone)'],
      ['gridex_ediel_technical_ack', 'ACL', 'FUNCTION mirror_prodat_subaddress_v1(p public.ediel_route_profiles, original public.ediel_messages, u jsonb, address text)'],
    ],
    s70WriterDefinitionsChanged: [
      ['gridex_billing_source', 'FUNCTION', 'ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'mirror_prodat_subaddress_v1(public.ediel_route_profiles, public.ediel_messages, jsonb, text)'],
      ['gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'],
      ['gridex_received_sources', 'FUNCTION', 'supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)'],
    ],
    // The preimage is projected row by row from the 349 observed rows of the preceding profile, see the workflow profile.
    s70WriterProfileCheck: { canonical: true, delta: { function_count: 352,
      canonical_definitions_sha256: '8ede47411aac77ef1b52a7c455aa1efb3173f4fe2d211feafa4720628e6afb34',
      before_catalog_sha256: '8666f320e00783079efc44d3f33fe999e380fff2730180f209ccbcaab35447ce',
    } },
    // Capture 53154401389: collection 18 (20270120680640 to 20270120680643).
    s71Schema: captured53154401389Schema,
    s71ChangedList: changed53154401389.changed,
    s71Modified: changed53154401389.modified,
    s71Removed: changed53154401389.removed,
    s71WriterNamesAdded: [[], [], 352],
    s71WriterAclChanged: [],
    s71WriterDefinitionsChanged: [['gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)']],
    // The preimage is the 351 rows of the preceding profile with the new body and language of the one changed writer.
    s71WriterProfileCheck: { canonical: true, delta: {
      canonical_definitions_sha256: '88b0ff4e52969437d6c9346f01d8823785cd2d93c9f0b58eabbfc7c41ac21c73',
      before_catalog_sha256: 'e6e6824668f255cb593743bbf0e6861c83839ada6a88fbcbcd16def7c9420c92',
    } },
    // Capture 53161064758: collection 19 (20270120680628 to 20270120680646).
    s72Schema: captured53161064758Schema,
    s72ChangedList: changed53161064758.changed,
    s72Modified: changed53161064758.modified,
    s72Removed: changed53161064758.removed,
    s72WriterNamesAdded: [['gridex_brp_changes.chosen_ground_v1'], [], 353],
    s72WriterAclChanged: [['gridex_brp_changes', 'ACL', 'FUNCTION chosen_ground_v1(c uuid, env text, brp text, at timestamp with time zone)']],
    s72WriterDefinitionsChanged: [
      ['gridex_brp_changes', 'FUNCTION', 'chosen_ground_v1(uuid, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'match_national_source_v1(uuid, text, uuid, uuid, uuid, timestamp with time zone, jsonb)'],
      ['gridex_brp_changes', 'FUNCTION', 'national_ground_v1(gridex_brp_changes.registry_grounds, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'],
      ['gridex_brp_changes', 'FUNCTION', 'supply_registry_basis_v1(uuid, text, uuid, uuid, text, text, text, timestamp with time zone)'],
    ],
    // The preimage is the 351 rows of the preceding profile with five new bodies, and the row of the new function.
    s72WriterProfileCheck: { canonical: true, delta: { function_count: 353,
      canonical_definitions_sha256: '26ec3b24db0fb9286de04404a701336f3dc1f71bae8406f9f4a924eb654d9342',
      before_catalog_sha256: '8a25d85021088e75304a11f7e62f98a92ba14f369419fdccff437d5973bbf417',
    } },
    // Capture 53163329879: registry changes after approval and the age of the inbound answer queue.
    s73Schema: captured53163329879Schema,
    s73ChangedList: [
      ['gridex_ediel_readiness', 'FUNCTION', 'own_configuration_changes_v1(uuid, jsonb, jsonb)'],
      ['public', 'FUNCTION', 'gridex_claim_inbound_answers_v1(text, uuid[], integer)'],
    ],
    s73Modified: [
      ['gridex_ediel_readiness', 'FUNCTION', 'own_configuration_changes_v1(uuid, jsonb, jsonb)'],
      ['public', 'FUNCTION', 'gridex_claim_inbound_answers_v1(text, uuid[], integer)'],
    ],
    s73Removed: [],
    s73WriterUnchanged: true,
    s73WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 53193914779: shared grid owner settlement and recheck from the registry file, and the supplier metering route for companies with two roles.
    s74Schema: captured53193914779Schema,
    s74ChangedList: [
      ['gridex_ediel_readiness', 'FUNCTION', 'legacy_utilts_setting_v1(uuid, text)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'verified_grid_owner_targets_v1(uuid, uuid, text, uuid, uuid)'],
      ['gridex_registry_import', 'ACL', 'FUNCTION governing_registry_file_v1()'],
      ['gridex_registry_import', 'ACL', 'FUNCTION move_grid_owner_cases_v1(p_from uuid, p_to uuid)'],
      ['gridex_registry_import', 'ACL', 'FUNCTION registry_owner_inputs_v1()'],
      ['gridex_registry_import', 'ACL', 'FUNCTION registry_owner_recheck_v1(p_source text, p_ui_run uuid)'],
      ['gridex_registry_import', 'ACL', 'FUNCTION registry_owner_work_v1(p_source text)'],
      ['gridex_registry_import', 'CONSTRAINT', 'owner_rechecks owner_rechecks_pkey'],
      ['gridex_registry_import', 'CONSTRAINT', 'owner_settlement_checks owner_settlement_checks_pkey'],
      ['gridex_registry_import', 'FK CONSTRAINT', 'owner_rechecks owner_rechecks_actor_id_fkey'],
      ['gridex_registry_import', 'FUNCTION', 'governing_registry_file_v1()'],
      ['gridex_registry_import', 'FUNCTION', 'move_grid_owner_cases_v1(uuid, uuid)'],
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_inputs_v1()'],
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_recheck_v1(text, uuid)'],
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_work_v1(text)'],
      ['gridex_registry_import', 'ROW SECURITY', 'owner_rechecks'],
      ['gridex_registry_import', 'ROW SECURITY', 'owner_settlement_checks'],
      ['gridex_registry_import', 'TABLE', 'owner_rechecks'],
      ['gridex_registry_import', 'TABLE', 'owner_settlement_checks'],
      ['public', 'ACL', 'FUNCTION ediel_recheck_registry_grid_owners_v1(p_person uuid)'],
      ['public', 'ACL', 'FUNCTION ediel_settle_registry_grid_owners_v1(p_person uuid)'],
      ['public', 'FUNCTION', 'ediel_production_activation_options_v1(uuid, uuid, text)'],
      ['public', 'FUNCTION', 'ediel_recheck_registry_grid_owners_v1(uuid)'],
      ['public', 'FUNCTION', 'ediel_settle_registry_grid_owners_v1(uuid)'],
    ],
    s74Modified: [
      ['gridex_ediel_readiness', 'FUNCTION', 'legacy_utilts_setting_v1(uuid, text)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'verified_grid_owner_targets_v1(uuid, uuid, text, uuid, uuid)'],
      ['public', 'FUNCTION', 'ediel_production_activation_options_v1(uuid, uuid, text)'],
    ],
    s74Removed: [],
    s74WriterUnchanged: true,
    s74WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 53202728371: reviewed grid areas move to their registry owner, missing grid owner certificates are looked up, and duplicate names match without company form.
    s75Schema: captured53202728371Schema,
    s75ChangedList: [
      ['gridex_registry_import', 'ACL', 'FUNCTION grid_owner_match_key_v1(p_name text)'],
      ['gridex_registry_import', 'ACL', 'FUNCTION registry_electricity_owners_v1()'],
      ['gridex_registry_import', 'ACL', 'FUNCTION reviewed_grid_area_work_v1()'],
      ['gridex_registry_import', 'CONSTRAINT', 'reviewed_grid_areas reviewed_grid_areas_pkey'],
      ['gridex_registry_import', 'FK CONSTRAINT', 'reviewed_grid_areas reviewed_grid_areas_old_owner_id_fkey'],
      ['gridex_registry_import', 'FUNCTION', 'grid_owner_match_key_v1(text)'],
      ['gridex_registry_import', 'FUNCTION', 'registry_electricity_owners_v1()'],
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_inputs_v1()'],
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_work_v1(text)'],
      ['gridex_registry_import', 'FUNCTION', 'reviewed_grid_area_work_v1()'],
      ['gridex_registry_import', 'INDEX', 'reviewed_grid_areas_old_owner_idx'],
      ['gridex_registry_import', 'ROW SECURITY', 'reviewed_grid_areas'],
      ['gridex_registry_import', 'TABLE', 'reviewed_grid_areas'],
      ['public', 'ACL', 'FUNCTION ediel_grid_areas_without_owner_v1()'],
      ['public', 'ACL', 'FUNCTION ediel_registry_certificate_candidates_v1()'],
      ['public', 'ACL', 'FUNCTION ediel_settle_registry_grid_areas_v1(p_person uuid)'],
      ['public', 'FUNCTION', 'ediel_grid_areas_without_owner_v1()'],
      ['public', 'FUNCTION', 'ediel_registry_certificate_candidates_v1()'],
      ['public', 'FUNCTION', 'ediel_settle_registry_grid_areas_v1(uuid)'],
    ],
    s75Modified: [
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_inputs_v1()'],
      ['gridex_registry_import', 'FUNCTION', 'registry_owner_work_v1(text)'],
    ],
    s75Removed: [],
    s75WriterUnchanged: true,
    s75WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 53235856522: collection 20 (20270120680650 to 20270120680694).
    s76Schema: captured53235856522Schema,
    s76ChangedList: changed53235856522.changed,
    s76Modified: changed53235856522.modified,
    s76Removed: changed53235856522.removed,
    s76WriterNamesAdded: [['gridex_billing_source.requested_end_before_z05_v1', 'gridex_received_sources.initial_meter_receipt_v1'], [], 355],
    s76WriterAclChanged: [['gridex_billing_source', 'ACL', 'FUNCTION requested_end_before_z05_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamp with time zone, end_at timestamp with time zone)'], ['gridex_received_sources', 'ACL', 'FUNCTION initial_meter_receipt_v1(c uuid, source_id uuid)']],
    s76WriterDefinitionsChanged: [
      ['gridex_billing_source', 'FUNCTION', 'ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'],
      ['gridex_billing_source', 'FUNCTION', 'requested_end_before_z05_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'],
      ['gridex_ediel_ack_guide', 'FUNCTION', 'bound_prodat_response_before_domain_effects_v1(public.ediel_messages, public.ediel_messages)'],
      ['gridex_received_sources', 'FUNCTION', 'initial_meter_receipt_v1(uuid, uuid)'],
      ['gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'],
    ],
    // The preimage is the 352 rows of the preceding profile with three new bodies, and the rows of the two new functions.
    s76WriterProfileCheck: { canonical: true, delta: { function_count: 355,
      canonical_definitions_sha256: '25c44dfc703c7848f9cbef1cf325df6a8cbb251cad0d5221c0dbea5f498ec294',
      before_catalog_sha256: 'f9d8a4c5c1f54b73601b3946572e191b7d1e714d9b84569932c645229d2b307e',
    } },
    // Capture 53284552419: failed certificate program checks are tried again every hour.
    s77Schema: captured53284552419Schema,
    s77ChangedList: [
      ['public', 'FUNCTION', 'ediel_recipient_check_next_v1(uuid)'],
    ],
    s77Modified: [
      ['public', 'FUNCTION', 'ediel_recipient_check_next_v1(uuid)'],
    ],
    s77Removed: [],
    s77WriterUnchanged: true,
    s77WriterProfileCheck: { canonical: true, delta: {} },
    // Capture 53311393784: opening verified grid owner routes handles many owners within the time limit and prepared reply routes open when a company is approved.
    s78Schema: captured53311393784Schema,
    s78ChangedList: [
      ['gridex_ediel_readiness', 'ACL', 'FUNCTION reply_route_untouched_v1(p_company_id uuid, p_profile_id uuid)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'open_verified_grid_owner_reply_v1(uuid, uuid, uuid, text, jsonb)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'pending_own_changes_v1(uuid)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'reply_route_untouched_v1(uuid, uuid)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'verified_grid_owner_targets_v1(uuid, uuid, text, uuid, uuid)'],
    ],
    s78Modified: [
      ['gridex_ediel_readiness', 'FUNCTION', 'open_verified_grid_owner_reply_v1(uuid, uuid, uuid, text, jsonb)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'pending_own_changes_v1(uuid)'],
      ['gridex_ediel_readiness', 'FUNCTION', 'verified_grid_owner_targets_v1(uuid, uuid, text, uuid, uuid)'],
    ],
    s78Removed: [],
    s78WriterUnchanged: true,
    s78WriterProfileCheck: { canonical: true, delta: {} },
    s21WriterNamesAndAclUnchanged: true,
    s21OnlySelectorBodyChanged: true,
    baselineRowsPins: ['96e5dbbc7f9ac327814a040a217d01119231002a232f1a831fb39eae90aef7d8',
      // The same rows and gridex_normalize_org_number, which BASE56 already has (from capture 2c968466).
      'bfaa31e0ad543884ee2ca58d6c97ee5282dd2edcd97bef906e0aa670e8b1bb6d',
      // Those and the three functions of collections 10 and 11 which BASE56 already has.
      '4f1b1d1d69184e78d4fe7154e21823ff22c85bc4605e416587ae93deef87d67a',
      // Those and gridex_luhn_valid, which BASE56 already has.
      '661f2a8fa789b69f6fd6c5d0a9da07417bf7c1bb714b545de5b51da764ff4c47'].sort(),
  })
})
