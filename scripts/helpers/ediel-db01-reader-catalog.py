"""Observe a bounded reader catalog on the workflow's already-running BASE56 database."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys


BASE = '56e58b95518ec4d5eef210ba16ba46228afb40ac'
READER_SCOPE_SHA256 = '819095ef9e903d7b57d8f1b9ef5a2b6c39f62fa332f633931774fd589aa3abac'
# Genuine CI capture 836f2d95 (run 47190880219) differs in this scope by exactly one reviewed line,
# GRANT USAGE ON SCHEMA public TO gridex_price_series_inspection_reader
# (20261203050200_ediel_price_series_invoice_inspection_rpc.sql:102; NOLOGIN NOINHERIT NOBYPASSRLS).
# Removing that line from 836f2d95 reproduces 819095ef exactly. Bound to that capture only.
READER_SCOPE_BY_SCHEMA = {
    '836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 800b91b2 (run 47285230135, 928fc621f) yields the same reader scope as
    # 836f2d95; its only catalog delta (20261203120000) lies outside this scope.
    '800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 4a4a4050 (run 47331508675, P9 1bfd1119a) yields the same reader scope;
    # 20261204100000 only narrows 18 table ACLs outside this scope.
    '4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture a6782105 (run 47330146368, e9800e044, P11) yields the same reader scope;
    # its only catalog delta (ten fresh-install legacy tables, 20261204163000) lies outside this scope.
    'a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 52401c3f (run 47379092351, P11 merge head bb341dfbe) = P9 4a4a4050 plus the
    # ten P11 fresh-install legacy tables; same reader scope.
    '52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 74b1c3fd (retention purge PR #1289) = 52401c3f plus the customer data purge
    # tables/functions (20261205100000..100200); same reader scope.
    '74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture f4b6432f (PR #1289 head 37871bb5b) = 74b1c3fd plus the company-scoped erasure
    # retention key (20261205100300); same reader scope.
    'f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture c7756e00 (PR #1291 head e457f7cf9, run 47525802230) = f4b6432f with only the
    # audit19_source_contract_v1 body changed (20261206090000/090100); same reader scope.
    'c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 57f286d3 (PR #1294 P4 head 17cc58f90, run 47554405896) = c7756e00 plus the P4
    # critical-row audit triggers/function body, audit_logs policy and AUDIT19 pin; same reader scope.
    '57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture d7f592e7 (PR #1292 head 68cb8d292, run 47584126328) = 57f286d3 plus the portal/application
    # retention model, the narrow record_target_guard_v1 exception and the AUDIT19 portal keys; same reader scope.
    'd7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 42bc6c41 (PR #1295 head 1bea3e169, run 47632577111) = d7f592e7 plus the customer retention
    # fiscal-year/erasure plan forwards (20261207200000..200200); same reader scope.
    '42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 92dcc049 (PR #1298 head 36d326e6c, run 47644296741) = 42bc6c41 plus the customer-data purge
    # system actor (account, membership grant/trigger and protection guard); same reader scope.
    '92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture b47ba9d0 (PR #1293 head a023e55f1, run 47656737514) = 92dcc049 plus the one-off wipe of the
    # flagged test customers and its storage-deletion queue; same reader scope.
    'b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture f3e10bd1 (PR #1305 head 337b67ee4, run 47671261101) = b47ba9d0 plus the TERM01.05
    # price-basis contract scope (20261205160000); same reader scope.
    'f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture ff862523 (schema batch PR #1313 head 0f61bbd24, run 47700258957) = f3e10bd1 plus
    # white-label tables (20261207400000) and the provider mirror credited guard (20261207950000); same reader scope.
    'ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture b069a277 (PR #1304 head aaef6839d, run 47703262458) = ff862523 plus BILLNEG01.04
    # single-invoice credit notes (20261207900000) and two authenticated EXECUTE grants
    # (20261207800000, 20261207810000); same reader scope.
    'b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 77ca6d7e (PR #1319 head 656eaea17, run 47738963698) = b069a277 plus invoice credit
    # totals (20261208000000), public offer VAT fraction (20261208100000) and retention purge batch limit
    # (20261208300000); same reader scope.
    '77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 025b4f3c (step-1 schema batch PR #1336 head 3f6bb1a84, run 47883179264) = 77ca6d7e plus
    # the S1-A/B/C/E/G migrations 20261208510000-20261208570000; same reader scope.
    '025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture bdd7df35 (step-2 train PR #1349 head 63c05731c, run 47998255597) = 025b4f3c plus
    # 20261208580000-20261208610100; same reader scope.
    'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 81fd49fe (step-3 train PR #1354 head 0e3d14ee5, run 48028280975) = bdd7df35 plus
    # 20261208700000-20261208729000; same reader scope.
    '81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 0f7807d3 (step-3 train PR #1354 head 860716066, run 48048305881 attempt 2) = 81fd49fe with
    # the corrected 20261208700000/20261208710000; same reader scope.
    '0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 7c99ca55 (PR #1354 head d9e7d1005, run 48106437852) = 0f7807d3 plus the F-6 company
    # guards and company-scoped key of 20261208700000/20261208710000; same reader scope.
    '7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 38c80a3c (PR #1361 head d841f8a58, run 48506298150) = 7c99ca55 plus the ACK causality
    # second-precision bodies of 20261208840000; same reader scope.
    '38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a':
        '4613b959f64c1e16769bdb3516ac9a179f63a245c15762d49e6c7eac65a53bb4',
    # Genuine CI capture 4e30d381 (combined train PR #1362 head ae5fa682e, run 48588438387). The reader scope is
    # computed from this capture, not copied: 20261210100000 replaces the SELECT policy pair on public.ediel_messages
    # and 20261208801000 adds ediel_messages.requeue_of_message_id.
    '4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 0d15cf19 (train PR #1362 head 85614098f, run 48651222062) = 4e30d381 plus 20261213000100
    # and 20261213100000-20261213100300; computed from this capture: same reader scope.
    '0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 8bbba44e (train PR #1362 head 2824d7af9, run 48705760444) = 0d15cf19 minus the
    # customer_protected_identities company guard policy (20261213104100); computed from this capture: same reader scope.
    '8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 1292d63f (PR #1383 head 5d3dc23ac, run 48769013683) = 8bbba44e plus 20261213104000,
    # 200100, 290000 and 310000; computed from this capture: same reader scope.
    '1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture ec8a1562 (PR #1383 head 6bbc15014, run 48777192123) = 1292d63f plus 20261213200000 and
    # 20261213200150; computed from this capture: same reader scope.
    'ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 89d6e0ea (PR #1383 head 77387ff9e, run 48826975619) = ec8a1562 with the company-scoped
    # split-child index; computed from this capture: same reader scope.
    '89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture fc324c3d (PR #1392 head d49880a2a, run 48871632946) = 89d6e0ea plus 20261213410000,
    # 420000, 510000 and 600000; computed from this capture: same reader scope.
    'fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 08bc56d5 (PR #1436 head 8027a273c, run 49007412403) = fc324c3d plus the CRL source
    # system proposals (20261213900000); computed from this capture: same reader scope.
    '08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 8a69196c (PR #1441 head e4245813d, run 49042376663) = 08bc56d5 with only the drift alarm
    # kind check constraint extended (20261214010000); computed from this capture: same reader scope.
    '8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48':
        '248b3cb5c81a0ff26755170ca39e42270b48f191b2bd764624f6eae52c22b49e',
    # Genuine CI capture 88f2eaa0 (PR #1446 head 01f5558c1, run 49087266092) = 8a69196c with TRUNCATE revoked from
    # anon/authenticated on every table (20261214100000). Computed from this capture: the reader scope changes only in
    # the public.ediel_messages table ACL (GRANT ALL -> all privileges except TRUNCATE for anon and authenticated).
    '88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Genuine CI capture 92e5d186 (PR #1455 head 922744da3, run 49125151394) = 88f2eaa0 with only four function bodies
    # replaced (20261214200000 ediel_read_* company scope, 20261214600000 CRL source platform admin); computed from
    # this capture: same reader scope.
    '92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Genuine CI capture 4871ff7a (PR #1456 head cb0c0d8c9, run 49151239265) = 92e5d186 plus one new service_role-only
    # function public.gridex_avtalslank_preparation_v1 and its ACL (20261215000000); computed from this capture: same
    # reader scope.
    '4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Genuine CI capture d5758588 (PR #1462 head e8497ab11, run 49173510716) = 4871ff7a plus the customer purge
    # outstanding-count function (20261214800000) and the contract termination first-notice-wins forward
    # (20261215200000); computed from this capture: same reader scope.
    'd575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Workspace capture 49343838520 must preserve the reviewed reader catalog.
    'd2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Calendar capture 49390570238 must preserve the reviewed reader catalog.
    '9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Initial invitation capture 49529315474 preserves the reader catalog.
    '7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # DB176 capture 49776992196 retains the exact reader scope.
    '9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # ACK route validity, OPS upgrade 17236096321. Reader scope unchanged.
    'de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # K06 metering day. Unchanged reader scope.
    'b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Metering direction coverage. Unchanged reader scope.
    'df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Metering watch supply recheck. Unchanged reader scope.
    '65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Estimated Z04L and mixed metering direction. Unchanged reader scope.
    '7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Separate E66 energy and peak reviews. Unchanged reader scope.
    '23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Approval dates and mandate coverage. Unchanged reader scope.
    'd29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # AGT freshness after representation changes. Unchanged reader scope.
    '06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # E73 monthly request constraint only. Unchanged reader scope.
    '2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Z04 UTC and billing bindings. Reader scope unchanged.
    '98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # R15 only changes the permission group writer. Same reader scope.
    '5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # T26 only changes deadline comparisons outside the reader scope.
    '7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # R44.3 E33 settlement recipient guard and catalog purge. Same reader scope.
    '048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # T26 termination anchor and G03 beneficiary permission-end fence. Same reader scope.
    '226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # T26 grid owner notice channels; production convergence is a clean-replay no-op. Same reader scope.
    'b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # T26 channel audit rows and customer_contracts.termination_notice_received_at. Same reader scope.
    '3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Command-only trigger guard for termination_notice_received_at. Same reader scope.
    '162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546':
        '24dc443b9ea80eb2213ebca98d85364dcd6c250c1672f6e06a337505eb635e18',
    # Production value constraints (20261222050000). Computed from this capture: the only difference in the
    # scope is twelve CHECK constraints on public.ediel_messages. Reader bodies, columns, ACLs and policies are unchanged.
    'c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa':
        'ae5b067f10fd1ce8781f2218faad2baea95905a44dbc3a45c743f132a7f12ee2',
    # Combined R44.3 delivery (20261222100000 to 20261223920100). Computed from this capture against c34f39df: new
    # POLICY public.ediel_messages protected_customer_select_guard; new POLICY public.ediel_messages
    # protected_customer_update_guard; changed TABLE public.ediel_messages (message_code text NOT NULL, message_intent
    # text) and its message_standard list, which also takes 'email' (20261223920000). Nothing else in the scope
    # differs; the policies dropped by 20261223920100 are on tables outside it.
    '3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51156461620: owner in the staff role normalizer, OPS user management unchanged (20261222060000). Same reader scope.
    'f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51200425407: Collection 1 of R44.5.6 changes the rule review, interruption review, CRL source and leading zero functions. Same reader scope.
    'db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51223054102: Z15C keep-closed and Z15 ending review functions. Same reader scope.
    '8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51225262559: protection classes, corrected billing underlay exits and the new-business gate. Same reader scope.
    '98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51534254639: the readable received Z02 (20261226300000). Same reader scope.
    'efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51547749540: collection 5 (20261227000000, 20261227800000). Same reader scope.
    '1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51556392815: collection 4 (20261226700000, 20261226800000, 20261227100000). Same reader scope.
    '86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51578143885: collection 6 (20261227200000 to 20261231850000). Same reader scope.
    '2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51586895434: collection 7 (20261230000000 to 20261231870000). Same reader scope.
    '1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6':
        'bd7684dc153598dc47de84f75e1eea00e7e27e77d72a28870e88611031f59076',
    # Capture 51625818591: collection 8 (20261231880000 to 20270102100000). Computed from this capture against 1017ed72: public.ediel_messages gets FORCE ROW LEVEL SECURITY and authenticated keeps SELECT only (20261231886000). Nothing else in the scope differs.
    '6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51641968002: Two function bodies outside the reviewed closures changed: the waiting queue claim and the rejected sender reading.. Same reader scope.
    '48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51671183104: Tenant lifecycle guards on ediel_outbox for every role. Same reader scope.
    'cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51641992666: collection 9 (20270102200000 to 20270102213000). Same reader scope.
    'e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51672469814: Collection 9 with the tenant lifecycle guards for every role. Same reader scope.
    'bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51711458254: collections 10 and 11 (20261229000000 to 20270120540091). Same reader scope.
    'ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51717850457: collection 12 (20270120500000 to 20270120596000). Same reader scope.
    '3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51791206983: collection 13 (20270120593001 to 20270120631001). Same reader scope.
    '256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 51807160921: collection 14 (20270120632001 to 20270120640001). Same reader scope.
    '46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84':
        '0999452715ee9303e67a234f001a63fed3d70e0badb023f1426e80fc299d237d',
    # Capture 52036754023: collection 15 (20270120641001 to 20270120679071). The projection now reads the receipt
    # after a confirmed loss (20270120665001); nothing else in the reader scope changes.
    '2e273fc7401c7296eaad023466a3c4edd7f28b0916510704bdf8b859213f9106':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52077850103: Enforce the existing address version on facility replies. Same reader scope.
    '183b555c69483d8da747449655af5e23978edb0baddef8f265345eed44f157f6':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Captures 52190356851 and 52193116194 through 20270120679098. Identical bounded reader scope.
    '4582242cb72fd0f1edb7c71fc236ba315b2a5c62b840f57a31f46348bdfdba22':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52201621635 through 20270120679143. No change to reader scope or grants.
    '4bc4d653201774b6cd684f9a2f51d6cc04de232b194b6b8b56094c64f6795ae0':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52358759823 through 20270120679162. M08 adds no DB01 reader or grant.
    '4961cff26a28008132981c78bf756b3a5b3f2d701ad54363c3194ad4bf38c40a':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52636457940 through 20270120679195. No reader scope changes.
    'e884dd747ee22ee4d1fefa6b38ddfaa035350a9438bb4edff56c026d92661824':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52643390486 through 20270120679197. No reader scope changes.
    'bc0f926db97bb62a140ace7080d0d4ab517957406f35d4b8c2a5df3591426716':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52795150073 through 20270120679241. Unchanged reader scope.
    '8c8dd147022a954d01f7a859fb26c367917c2d4e29b40f662b76d1f130ab9734':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52837121660 through 20270120679257. Unchanged reader scope.
    'a4c7c15e2e0bf3014a0e45ff73af11529c5a8418152db9ea72bddfa117c87912':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52844561775 through 20270120679269. Unchanged reader scope.
    'e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52938920582 through 20270120679276. Unchanged reader scope.
    'ebb5e8e39fcf23199928c75b9d4b5563ec86af5b0fadb8c6401073e5b4c0bb56':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 52965694655 through 20270120679277. Unchanged reader scope.
    'da526068250d9502b49818b704c99e21053a7ccce393416df9b27b886680c0db':
        'bd8386d9365111612e1fa233c4f9fb368690971ee546de273fcb99276fa8326b',
    # Capture 53028084590: collection 16 (20270120679278 to 20270120680052). Signed-in sessions no longer read whole rows of ediel_messages (20270120679279); columns are granted one by one.
    '2cc69f70664e3322ae74c52295ebaa04b0d67dc339bd55b919a103a8273643c0':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53133552161: collection 17 (20270120680220 to 20270120680627). Same reader scope.
    'cc63930db2b18098f063bcdc40c852d1a301edd447e1984acffc43108bcaf3b6':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53154401389: collection 18 (20270120680640 to 20270120680643). Same reader scope.
    '7df06dd5e720a5952a573d2fd33cfa5313c60a09a3829aa8f4a0c7f127f815ca':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53161064758: collection 19 (20270120680628 to 20270120680646). Same reader scope.
    'a27054a217deeb255d804925d070fc3c13dfb89c14cd9a993388139bf57ecdc8':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53163329879: registry changes after approval and the age of the inbound answer queue. Same reader scope.
    'c3c1638414548411c3633de2dd6cfd032c500b6f23a022d672bf250ad24b8663':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53193914779: shared grid owner settlement and recheck from the registry file, and the supplier metering route for companies with two roles. Same reader scope.
    'fdcadde2214ec4eb57f26a61d4d63cc3d2be9a19ecf83c68d6144a642c561dd6':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53202728371: reviewed grid areas move to their registry owner, missing grid owner certificates are looked up, and duplicate names match without company form. Same reader scope.
    '53b6d1ebf05f9d0fe6b998f4359e1e5d0fa2892633750e05e5d3473483c5230e':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53235856522: collection 20 (20270120680650 to 20270120680694). Same reader scope.
    '539369defba62ac20addead2eabb5696e1d40ca66b04a4ca00100911a600b68f':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53284552419: failed certificate program checks are tried again every hour. Same reader scope.
    'b7907ad932d72d030d575d546b904c123764188d2afa3786451c9835deda13f4':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
    # Capture 53311393784: opening verified grid owner routes handles many owners within the time limit and prepared reply routes open when a company is approved. Same reader scope.
    '6e657844e3d84462ae4e9d3999a02b83179c3f4602604d95b0d002232f0843dd':
        'bda7f7af16051c679f9a46678d0f83f58ba3fdcacc8d3e0f7447c3fdcb258c1e',
}
MIGRATION = 'supabase/migrations/20261124023900_portal_verified_supply_ends.sql'
MIGRATION_SHA256 = '1069dcccc590d76fe0ce24f47400be5d83decc079d695c058c3cbb224db9aaa3'
OBSERVER = 'scripts/helpers/ediel-db01-reader-catalog.py'
WRAPPER = 'accepted_source_basis_v1'
PROJECTION = 'accepted_source_projection_current_v1'
OLD_WRAPPER = 'e9d3df182a52ef5228ba54d96197770cb67e4e3bb91bc5cbee19103ea57adbed'
CURRENT_BODIES = {
    WRAPPER: 'a7ef48bb05809d97dcf50ff438ced36c0761e3196618238de234c517046df236',
    PROJECTION: '50134d81ff4e119529def83b86287800cc464bb536cb0dbc3743def9ac6eb487',
}
TABLES = {
    'public.ediel_messages', 'gridex_ediel_transport.attempts', 'gridex_outbound_dispatch.attempts',
    'gridex_outbound_dispatch.events', 'gridex_outbound_dispatch.originals',
}
TRANSPORT_SCHEMA = 'gridex_ediel_transport'
READER_NAMESPACES = {name.split('.')[0] for name in TABLES}
SCHEMA_HEADER = re.compile(r'^-- Name: (.*?); Type: (.*?); Schema: (.*?); Owner: (.*?)\n--\n', re.M)


def reader_scope_digest(schema):
    keys = set()
    for name in CURRENT_BODIES:
        keys.add((TRANSPORT_SCHEMA, 'FUNCTION', name + '(public.ediel_messages)'))
        keys.add((TRANSPORT_SCHEMA, 'ACL', 'FUNCTION ' + name + '(p_message public.ediel_messages)'))
    for name in READER_NAMESPACES:
        keys.update({('-', 'SCHEMA', name), ('-', 'ACL', 'SCHEMA ' + name)})
    for identity in TABLES:
        namespace, table = identity.split('.')
        keys.update({(namespace, 'TABLE', table), (namespace, 'ACL', 'TABLE ' + table),
                     (namespace, 'ROW SECURITY', table)})
    objects = {key: [] for key in keys}
    headers = list(SCHEMA_HEADER.finditer(schema))
    for index, header in enumerate(headers):
        name, kind, namespace, owner = header.groups()
        key = namespace, kind, name
        is_default = kind == 'DEFAULT ACL' and namespace in READER_NAMESPACES | {'-'}
        is_policy = kind == 'POLICY' and namespace + '.' + name.split()[0] in TABLES
        if key in keys or is_default or is_policy:
            end = headers[index + 1].start() if index + 1 < len(headers) else len(schema)
            objects.setdefault(key, []).append([owner, schema[header.end():end].strip().removesuffix('--').strip()])
    scope = json.dumps(sorted(objects.items()), separators=(',', ':'))
    return sha256(scope.encode()).hexdigest()


QUERY = """
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path TO pg_catalog;
WITH scopes(schema_name, object_name) AS (VALUES
    ('public', 'ediel_messages'), ('gridex_ediel_transport', 'attempts'),
    ('gridex_outbound_dispatch', 'attempts'), ('gridex_outbound_dispatch', 'events'),
    ('gridex_outbound_dispatch', 'originals')
), principal AS (
    SELECT oid, rolname FROM pg_roles WHERE rolname IN
      ('anon', 'authenticated', 'authenticator', 'service_role', 'postgres', 'gridex_ediel_retention_owner')
), relation_scope AS (
    SELECT n.nspname||'.'||c.relname identity, c.oid, n.oid namespace_oid, pg_get_userbyid(c.relowner) owner,
      c.relkind, c.relrowsecurity rls, c.relforcerowsecurity force_rls, c.relacl::text raw_acl,
      (SELECT jsonb_object_agg(pr.rolname,
         (SELECT jsonb_object_agg(priv,has_table_privilege(pr.oid,c.oid,priv))
            FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']::text[]) priv))
         FROM principal pr) effective
    FROM scopes s JOIN pg_namespace n ON n.nspname=s.schema_name
    JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=s.object_name
), functions AS (
    SELECT p.proname name, p.oid, n.oid namespace_oid, pg_get_userbyid(p.proowner) owner,
      p.proacl::text raw_acl, p.prosecdef security_definer, p.provolatile volatility, p.proconfig settings,
      encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') body_sha256,
      (SELECT jsonb_object_agg(pr.rolname,has_function_privilege(pr.oid,p.oid,'EXECUTE')) FROM principal pr) "execute"
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='gridex_ediel_transport' AND p.proname IN
      ('accepted_source_basis_v1','accepted_source_projection_current_v1')
      AND p.pronargs=1 AND p.proargtypes[0]='public.ediel_messages'::regtype
), namespaces AS (
    SELECT n.nspname name, n.oid, pg_get_userbyid(n.nspowner) owner, n.nspacl::text raw_acl,
      (SELECT jsonb_object_agg(pr.rolname,has_schema_privilege(pr.oid,n.oid,'USAGE')) FROM principal pr) usage
    FROM pg_namespace n WHERE n.nspname IN (SELECT schema_name FROM scopes)
), default_acl AS (
    SELECT coalesce(n.nspname,'') schema_name, pg_get_userbyid(d.defaclrole) owner,
      d.defaclobjtype object_type, d.defaclacl::text raw_acl
    FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
    WHERE d.defaclobjtype IN ('r','f') AND (d.defaclnamespace=0 OR n.nspname IN (SELECT schema_name FROM scopes))
)
SELECT jsonb_build_object(
    'database',(SELECT jsonb_build_object('oid',oid,'name',datname,'system_identifier',
         (pg_control_system()).system_identifier::text) FROM pg_database WHERE datname=current_database()),
    'functions',coalesce((SELECT jsonb_agg(f ORDER BY name) FROM functions f),'[]'),
    'tables',coalesce((SELECT jsonb_agg(t ORDER BY identity) FROM relation_scope t),'[]'),
    'namespaces',coalesce((SELECT jsonb_agg(n ORDER BY name) FROM namespaces n),'[]'),
    'default_acl',coalesce((SELECT jsonb_agg(a ORDER BY schema_name,owner,object_type) FROM default_acl a),'[]')
);
COMMIT;
"""


def function_matches(function, body, volatility):
    return (
        function['owner'] == 'postgres' and function['raw_acl'] == '{postgres=X/postgres}'
        and function['security_definer'] and function['volatility'] == volatility
        and function['settings'] == ['search_path=pg_catalog', 'TimeZone=UTC']
        and function['body_sha256'] == body
        and function['execute'] == {
            'postgres': True, 'anon': False, 'authenticated': False, 'authenticator': False,
            'service_role': False, 'gridex_ediel_retention_owner': False,
        }
    )


def findings(snapshot, before=None):
    functions = {row['name']: row for row in snapshot['functions']}
    bodies = {WRAPPER: OLD_WRAPPER} if before is None else CURRENT_BODIES
    problems = []
    if set(functions) != set(bodies) or any(
        not function_matches(functions[name], body, 'v' if name == WRAPPER else 's')
        for name, body in bodies.items() if name in functions
    ):
        problems.append('function_preimage_or_target_changed')
    if {row['identity'] for row in snapshot['tables']} != TABLES:
        problems.append('table_scope_changed')
    if {row['name'] for row in snapshot['namespaces']} != {name.split('.')[0] for name in TABLES}:
        problems.append('namespace_scope_changed')
    if before is not None:
        if before['mismatches']:
            problems.append('base_preimage_unqualified')
        for field in ('database', 'container', 'tables', 'namespaces', 'default_acl'):
            if snapshot[field] != before[field]:
                problems.append(field + '_changed_since_preimage')
        previous_functions = {row['name']: row for row in before['functions']}
        current_wrapper, old_wrapper = functions.get(WRAPPER, {}), previous_functions.get(WRAPPER, {})
        if not old_wrapper or current_wrapper.get('oid') != old_wrapper['oid']:
            problems.append('existing_wrapper_oid_changed')
    return problems


def observe():
    phase = sys.argv[1]
    if phase not in ('before', 'after'):
        raise ValueError('unknown observation phase')
    receipt_path = Path(os.environ['GRIDEX_DB01_NATIVE_RECEIPT'])
    receipt = json.loads(receipt_path.read_text())
    root = Path(receipt['root_path'])
    blobs = receipt['root_source']['blobs']
    schema = (root / 'supabase/schema.sql').read_bytes()
    schema_sha256 = sha256(schema).hexdigest()
    reader_sha256 = reader_scope_digest(schema.decode())
    if (receipt['base_sha'] != BASE or schema_sha256 != blobs['supabase/schema.sql']['sha256']
            or reader_sha256 != READER_SCOPE_BY_SCHEMA.get(schema_sha256, READER_SCOPE_SHA256)
            or sha256((root / MIGRATION).read_bytes()).hexdigest() != MIGRATION_SHA256
            or blobs[MIGRATION]['sha256'] != MIGRATION_SHA256
            or blobs[OBSERVER]['sha256'] != sha256(Path(__file__).read_bytes()).hexdigest()):
        raise RuntimeError('unqualified BASE56/ROOT source for the reader observation')
    config = (Path(receipt['base_path']) / 'supabase/config.toml').read_text()
    project = re.search(r'^project_id\s*=\s*"([\w-]+)"', config, re.M)
    if not project:
        raise RuntimeError('owned BASE56 project identity is unavailable')
    container = 'supabase_db_' + project[1]
    docker_id = subprocess.check_output(
        ['docker', 'inspect', '--format', '{{.Id}} {{.Image}} {{.State.Running}}', container], text=True,
    ).strip().split()
    if len(docker_id) != 3 or docker_id[2] != 'true':
        raise RuntimeError('owned BASE56 database is unavailable')
    result = subprocess.run(
        ['docker', 'exec', '-i', docker_id[0], 'psql', '-U', 'postgres', '-d', 'postgres', '-XqAt',
         '-v', 'ON_ERROR_STOP=1'],
        input=QUERY, text=True, check=True, stdout=subprocess.PIPE,
    )
    snapshot = json.loads(result.stdout)
    runner_system = subprocess.check_output([
        'psql', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1',
        '-c', 'SELECT (pg_control_system()).system_identifier::text',
    ], text=True).strip()
    if snapshot['database']['system_identifier'] != runner_system:
        raise RuntimeError('reader catalog is not on the owned runner database')
    snapshot['container'] = {'id': docker_id[0], 'image_id': docker_id[1]}
    before = None if phase == 'before' else json.loads(
        (receipt_path.parent / 'current-reader-catalog-before.json').read_text()
    )
    if before is not None and (before['checkout_sha'] != receipt['checkout_sha']
                               or before['source_schema_sha256'] != schema_sha256
                               or before['source_reader_scope_sha256'] != reader_sha256
                               or before['status'] != 'OBSERVED_ONLY'
                               or before['native_or_approval_credit'] is not False):
        raise RuntimeError('reader catalog preimage has different provenance')
    snapshot['mismatches'] = findings(snapshot, before)
    snapshot['source_schema_sha256'] = schema_sha256
    snapshot['source_reader_scope_sha256'] = reader_sha256
    snapshot['source_migration_sha256'] = MIGRATION_SHA256
    snapshot['status'] = 'OBSERVED_ONLY'
    snapshot['native_or_approval_credit'] = False
    snapshot['checkout_sha'] = receipt['checkout_sha']
    (receipt_path.parent / ('current-reader-catalog-' + phase + '.json')).write_text(
        json.dumps(snapshot, indent=2, sort_keys=True) + '\n'
    )


if __name__ == '__main__':
    observe()
