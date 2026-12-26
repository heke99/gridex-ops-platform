// masterplan: DB-01, AT-DB-01
// Static native configuration admission over actual Git sources and a declared
// local-only status fixture. No database, native case or certification executes.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {afterAll, afterEach, beforeAll, beforeEach, expect, it, vi} from 'vitest'

// Each case starts Python; a loaded runner with coverage needs more than the default 5 s.
vi.setConfig({ testTimeout: 60_000 })

const s01DependencyExtensions = [
  {
    "name": "gridex_utilts_binding.esco_local_time_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "esco_local_time_v1(text, text)"
    ],
    "body_sha256": "45b07776f975f4285e0691642071da7c722862577f9dd2872f13e8bc80350ed1"
  },
  {
    "name": "gridex_utilts_binding.require_s01_l359_basis_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "require_s01_l359_basis_v1(uuid, uuid)"
    ],
    "body_sha256": "7e0f5b2674a1c6a9b23eac66f3e16873e76f00eb2057617458e5ecc954377269"
  },
  {
    "name": "gridex_utilts_binding.s01_l359_area_identity_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "s01_l359_area_identity_v1(jsonb, text)"
    ],
    "body_sha256": "2a435fae6a521b93e327c2931af685a1527b6f2e360d75d1b92472665e702651"
  },
  {
    "name": "gridex_utilts_binding.s01_l359_item_matches_v1",
    "identity": [
      "gridex_utilts_binding",
      "FUNCTION",
      "s01_l359_item_matches_v1(jsonb, jsonb)"
    ],
    "body_sha256": "0c16b7b82ae38b73eed6c81f9249d1ec485bab4401885e2f00f1c632769f55c8"
  }
]

type Input = {mode: string; git_blob_oid: string; sha256: string}
const root = resolve(__dirname, '..'), baseRevision = '56e58b95518ec4d5eef210ba16ba46228afb40ac'
const producer = 'lib/ediel/testing/agtEngine.ts', kernel = 'lib/ediel/core/kernel.ts'
const kernelLegacy = 'lib/ediel/core/kernelLegacy.ts'
const facade = 'lib/ediel/rulebook/canonicalEdielFacade.ts'
const declarationGuardPath = 'supabase/migrations/20261129215100_reject_overlapping_ediel_customer_declarations.sql'
const declarationGuardSchemas = [
  '406ea36e9c8b3c0ef403925ebf050f1aa3d7e6483d7a6cb7a225b69ecef883ac',
  '66c01e5981ed81eef35e3e7e408cec0b16a991ba9298bd53314ee435069edbae',
  '14ee8db3cd2782ffb60ffe509c08f809821bc038e22900eddff4d269e509a19a',
  'f38815b254f76906d016f83a600a3d6bddc05ed75567e77022b4d594905b9ad2',
  '549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f',
  '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8',
  '9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3',
  '836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd',
  '800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28',
  '4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365',
  'a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef',
  '52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff',
  '74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6',
  'f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55',
  'c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add',
  '57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f',
  'd7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d',
  '42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0',
  '92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb',
  'b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99',
  'f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7',
  'ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f',
  'b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25',
  '77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2',
  '025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9',
  'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1',
]
const declarationGuardCatalog = 'ba32059f081c2461c988d6c3c5d30451ffa29baa665bcb0b69b41fb631f412b8'
const classificationCapture = 'a8a7f8821de4d6af53e66f37f6513c99a844793a'
const currentFixtureSchemaSha = createHash('sha256').update(readFileSync(join(root, 'supabase/schema.sql'))).digest('hex')
const declarationGuardProfile = declarationGuardSchemas.includes(currentFixtureSchemaSha)
// 6ce5e818 only changes gridex_staff_role_profile_v1 (20261202190000), outside every DB01 closure.
// 9bf7c287 only restores gridex_utilts_binding.persist_series_v2 (20261202230000), outside every DB01 closure.
const utiltsMissingBgmSchemas = ['549c77d5bd2f2aae7adf05d940b0c4fe00b1626d1c2d267d97d5a8ff81bb1e0f', '6ce5e81801d0609cc88552e9ff136ae252b5c52157b8dbffbeb10bf8d13f11e8', '9bf7c28741b4f094c55c30901e7c311b199cfffe41255e27d39d09615ddb51a3', '836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd', '800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28', '4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365', 'a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef', '52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff', '74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6', 'f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55', 'c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add', '57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f', 'd7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9', 'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const utiltsMissingBgmCatalog = 'd2274beac33b2aac06422cebd586966e8f6bef2913c6a68445784452ece8cd50'
// 836f2d95 (d19d45037) changes only two guard-scope schema USAGE ACLs (20261203050200:102,124).
const priceSeriesInspectionSchema = '836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd'
// 800b91b2 (928fc621f) keeps the 836f2d95 guard scope byte-for-byte; only 20261203120000 objects outside it change.
// 4a4a4050 (P9, 1bfd1119a) keeps that guard scope; 20261204100000 only narrows 18 non-guard table ACLs.
// a6782105 (P11 on 800b91b2) and 52401c3f (P11 on 4a4a4050) only add ten fresh-install legacy tables.
const priceSeriesInspectionSchemas = [priceSeriesInspectionSchema, '800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28', '4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365', 'a67821051a417ec50ac6bc9f55f3c7bf36bfd626f21cc803f206140d3d1c43ef', '52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff', '74b1c3fda9f01c45936cb352a645fe5a4441924229a57a08c79c86b923f742d6', 'f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55', 'c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add', '57f286d3bfe357acf716c47e47be32a7353ea36cbf937eddb087dc5b91eace5f', 'd7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d','42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0','92dcc049c62cd002d33aa8a0df79d3d69ca9e69adbe9d9b74fbeb23e45e305bb','b47ba9d078a65fb4922712e99cb1f7726b15847fc65ca7d190ba5da531521f99','f3e10bd16d5b922c6bd5e1dcb25b3fc62f46bed444b793bdf82e50616a5929e7','ff8625234d3b21c4a99147351ccc289f3196eba05ea5508f8680dd06f190d28f','b069a277cf807e597927ebe3fdf5d251054d4615ea589b0e4babf04aa1f5dd25','77ca6d7e85cd7153068476ce5095d80fa67100143922bd19551b78d84eaaddd2','025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9', 'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const priceSeriesInspectionCatalog = 'fc32ad745395d616c35e47c4d37abbac1abe2c46c65d59fae536bd2a6bf89c07'
const utiltsMissingBgmProfile = utiltsMissingBgmSchemas.includes(currentFixtureSchemaSha)
// 025b4f3c (step-1 schema batch PR #1336, S1-E PR #1331) adds the normalised Swedish identity functions to the reader
// closure and changes customer_masterdata.basis_v1, regulated_supply.scope_v1 and supply_rescission.scope_v1.
const s1IdentitySchema = '025b4f3c0e0249ecec36f36ebbea88792f9046a32771b07f960d5414582f76f9'
const s1IdentityCatalog = '553df54cc58260611c58ff1e7199adafa05aa71cd614f3965c97ea1541378007'
// 0d15cf19 (train #1362 head 85614098f): same 881 guard identities and ACLs as 4e30d381; three reviewed guard bodies
// change (require_wire_v1 by 5139c5d38, context_v1 by 20261213100000, evaluate_request_period_v1 by 20261213100300).
const s4RestGuardSchema = '0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b'
const s4RestGuardCatalog = '5a4b73a78f660cb61d2c7b62b76ba6a4e9a9f2c8d9c44e1e23d4f297927f3636'
// bdd7df35 (step-2 train PR #1349) and 81fd49fe (step-3 train PR #1354) keep the 025b4f3c reader and guard profile.
const s1IdentityProfile = [s1IdentitySchema, 'bdd7df35cede42353434a55603a9415b0993e4b27d230fc1567f62c231d7ca62','81fd49fe3f2b1ec15ae3d089320e2b0501c2ddd56e83d947bb66cb7d2397c3a1','0f7807d3bd174d87570732d7c5c5d1f4789c9ee6eadc0a154ba1813bb82b50fa','7c99ca55420004d02be288bb727b581bdd6601d11a98908630819e52745d0664','38c80a3c0c5d13abd4345569c29ea289746e2828ddda1ccd08e66481cfc6558a','4e30d3815a1f7d137ac1701dc2120b69245d532ce5fd2f93ba6c61381a8d44fa','0d15cf192c2a835176bec5930ef48f4257a8abf0f289f9d63a57a661c188452b','8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3','1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f','ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0','89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806','fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0','08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f','9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78','de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1'].includes(currentFixtureSchemaSha)
// efefef38 (20261226300000): z02_readable_wire_v1 and its ACL join the 881 guard identities; seven guard bodies read the
// received source through it.
const z02ReadableSchemas = ['efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const z02ReadableCatalog = 'f0d0d169dc70769309489be152d3dc1e71c5c356d2dfcedc504814a2aba978b3'
const z02ReadableProfile = z02ReadableSchemas.includes(currentFixtureSchemaSha)
// 1dffd96a (20261227000000, 20261227800000): five new guard functions with their ACLs, one of them a reader, and six
// changed guard bodies.
const supplyReceptionSchemas = ['1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const supplyReceptionCatalog = '2cd469d7b023f563abcf731dc4f38933fcb28951159059bd64c4e280b2d8ba47'
const supplyReceptionProfile = supplyReceptionSchemas.includes(currentFixtureSchemaSha)
// 86d9716a (20261226700000, 20261227100000): thirteen new guard functions with their ACLs, two existing ones and two schemas
// now in the scope, five changed guard bodies, and header_company_basis_v1 left to the writer closure.
const registeredBasisSchemas = ['86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const registeredBasisCatalog = '686fae22bf909eb12cec1045927d184ba8b794957d839b419dc2daefcc198071'
const registeredBasisProfile = registeredBasisSchemas.includes(currentFixtureSchemaSha)
// 2c968466 (20261227200000, 20261227300000): four new guard functions with their ACLs, gridex_normalize_org_number now in the
// scope, four changed guard bodies and USAGE on one schema for the retention owner.
const wrongRecipientSchemas = ['2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const wrongRecipientCatalog = '9674cc02c96216c7391efbf3ce23bb2bd599acbd3f0b8f925ad05353e2038790'
const wrongRecipientProfile = wrongRecipientSchemas.includes(currentFixtureSchemaSha)
// 1017ed72 (20261230000000 to 20261231000000): six new guard functions with their ACLs and thirteen changed guard bodies.
const correctedSourcesSchemas = ['1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const correctedSourcesCatalog = '4916ead243cd85c89225181b2dbb2a38a26e367c4a2b7a1b4769c36c0089586b'
const correctedSourcesProfile = correctedSourcesSchemas.includes(currentFixtureSchemaSha)
// e21ac3ce (20270102213000): three new guard functions with their ACLs, all of them readers, and two changed guard bodies.
const replyRoutesSchemas = ['e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const replyRoutesCatalog = 'e82bfa15d3ef731261af14a9d320641705f17d621afed0fa827a09abc52cd051'
const replyRoutesProfile = replyRoutesSchemas.includes(currentFixtureSchemaSha)
// ec059ee5 (collections 10 and 11 (20261229000000 to 20270120540091)): 55 guard functions with their ACLs come into the scope, seventeen of them readers, and two leave it.
const collection11Schemas = ['ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const collection11Catalog = '4d3b17cd3298b8e2a3db4e7a00dc642ed98a2725b6c712c3fef2398166abcf4e'
const collection11Profile = collection11Schemas.includes(currentFixtureSchemaSha)
// 3ebb69f0 (collection 12 (20270120500000 to 20270120596000)): sixteen guard names and one overload with their ACLs come into the scope,
// seven of them readers, and guide_applies_v1 leaves it.
const collection12Schemas = ['3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const collection12Catalog = '70c4d9207bd333871f1d1cbd4ac102298ed77b54c514b92aa1f9dbd2238654c9'
const collection12Profile = collection12Schemas.includes(currentFixtureSchemaSha)
// 256f9fae (collection 13 (20270120593001 to 20270120631001)): twenty-four guards with their ACLs come into the scope, eleven of them readers. None leaves it.
const collection13Schemas = ['256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const collection13Catalog = 'fd9657f652b369aebcdea866356c1d08f97311f394f6b34e4158d055c847d14d'
const collection13Profile = collection13Schemas.includes(currentFixtureSchemaSha)
// 46c086d9 (collection 14 (20270120632001 to 20270120640001)): two guards with their ACLs come into the scope, one of them a reader, and the schema of that one. None leaves it.
const collection14Schemas = ['46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const collection14Catalog = '3a6f43b1ff9dc01bdceea89144c6ddae392a84a00108fef7021ea256ad9b9d8d'
const collection14Profile = collection14Schemas.includes(currentFixtureSchemaSha)
// 35ac86e8 (collection 15 (20270120641001 to 20270120679061)): 35 guards with their ACLs come into the scope, 11 of them readers. None leaves it.
const collection15Schemas = ['35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1']
const collection15Catalog = '189b4206c09a5392aba8707f26f8cf271861a2f254de4d7699e96a8095990100'
const collection15Profile = collection15Schemas.includes(currentFixtureSchemaSha)
const fixtureGuardCounts = collection15Profile
  ? {functions: 549, relations: 22, objects: 1223, readers: 312}
  : collection14Profile
  ? {functions: 517, relations: 22, objects: 1151, readers: 301}
  : collection13Profile
  ? {functions: 515, relations: 22, objects: 1145, readers: 300}
  : collection12Profile
  ? {functions: 491, relations: 22, objects: 1097, readers: 289}
  : collection11Profile
  ? {functions: 476, relations: 22, objects: 1065, readers: 282}
  : replyRoutesProfile
  ? {functions: 423, relations: 22, objects: 953, readers: 265}
  : correctedSourcesProfile
  ? {functions: 420, relations: 22, objects: 947, readers: 262}
  : wrongRecipientProfile
  ? {functions: 414, relations: 22, objects: 935, readers: 259}
  : registeredBasisProfile
  ? {functions: 409, relations: 22, objects: 925, readers: 255}
  : supplyReceptionProfile
  ? {functions: 395, relations: 22, objects: 893, readers: 241}
  : z02ReadableProfile
  ? {functions: 390, relations: 22, objects: 883, readers: 240}
  : s1IdentityProfile
  ? {functions: 389, relations: 22, objects: 881, readers: 239}
  : utiltsMissingBgmProfile
  ? {functions: 386, relations: 22, objects: 875, readers: 236}
  : declarationGuardProfile
  ? {functions: 384, relations: 22, objects: 871, readers: 235}
  : {functions: 383, relations: 18, objects: 864, readers: 235}
const adoptedFacadeRevision = 'ca892c14643181656e842bf4d8ffa8b6d829dec2'
const expectedBaseFacade: Input = {mode: '100644', git_blob_oid: 'a170889bc7a9463e757302989cb596e30f527c6f',
  sha256: 'd395ebef617da8181879605aaf486cae889950316af7e1967d83525ece6a2d8f'}
const expectedCurrentFacade: Input = {mode: '100644', git_blob_oid: 'e72d39b2fbc285ad6048909fe764e3e690763a7d',
  sha256: 'aa0a693d950f5eb7e8efed5b4185bf626b9fcf6abebd8fb500c3f333a7ee7bbc'}
const adoptedRevision = '231b9ef84e5a9c5e737c44dc9d72dd33edb0b56c'
const dependencies = [kernel, kernelLegacy, 'lib/ediel/core/outboundOwnerWitness.ts',
  'lib/ediel/rulebook/canonicalEdielFacade.ts', 'lib/ediel/testing/tgtCanonicalDraftRoute.ts',
  'lib/ediel/testing/agtRuntime.ts', 'lib/ediel/testing/agtRegistry.ts',
  'lib/ediel/testing/positiveFixtureAuthority.ts', 'lib/ediel/production/lifeEventCertificationSource.ts']
const git = (...args: string[]) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024})
const input = (revision: string, path: string): Input => {
  const metadata = git('ls-tree', revision, '--', path).split('\t')[0].split(' ')
  return {mode: metadata[0], git_blob_oid: metadata[2], sha256: createHash('sha256').update(git('show', `${revision}:${path}`)).digest('hex')}
}
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'db01-source-basis-'))), baseRoot = join(temp, 'base')
const receiptPath = join(temp, 'receipt.json'), statusPath = join(temp, 'status.json')
let receipt: Record<string, unknown>
let identities: Record<string, {base: Input; root: Input}>

let baseline: {receipt: typeof receipt; identities: typeof identities}
beforeAll(() => {
  for (const path of dependencies) {mkdirSync(dirname(join(baseRoot, path)), {recursive: true}); writeFileSync(join(baseRoot, path), git('show', `${baseRevision}:${path}`))}
  writeFileSync(statusPath, JSON.stringify({API_URL: 'http://127.0.0.1:54321', SERVICE_ROLE_KEY: 'unit-configuration-only', ANON_KEY: 'unit-configuration-only'}))
  // Parse the actual workflow's declared input lists; do not synthesize a native
  // execution receipt or assert that an inventory/case ran in this fixture.
  const declarations = execFileSync('python3', ['-c', `import ast,json,pathlib,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split("python3 - <<'PY'\\n",1)[1].split('\\n          PY',1)[0])
n={}
for x in ast.parse(s).body:
 if isinstance(x,ast.FunctionDef):break
 if isinstance(x,ast.Assign) and len(x.targets)==1 and isinstance(x.targets[0],ast.Name):
  k=x.targets[0].id
  if k in ['current_read_manifest','current_read_forwards','current_reader_callers','current_writer_inputs','forwards','repair','repair_unit','producer','producer_unit','canonical_dependencies','s01_current_owner','required','current_only','required_base']:
   n[k]=eval(compile(ast.Expression(x.value),'<declared-inputs>','eval'),n,n)
print(json.dumps({'root':n['required'],'base':n['required_base'],'reader':n['current_read_manifest']}))`], {cwd: root, encoding: 'utf8'})
  const declared = JSON.parse(declarations) as {root: string[]; base: string[]; reader: Array<Input & {path: string}>}
  identities = Object.fromEntries(dependencies.map(path => [path, {base: input(baseRevision, path), root: input('HEAD', path)}]))
  const rootInputs: Record<string, Input> = {...Object.fromEntries(dependencies.map(path => [path, identities[path].root])), [producer]: input('HEAD', producer), 'supabase/schema.sql': input('HEAD', 'supabase/schema.sql'),
    ...Object.fromEntries(declared.reader.map(item => [item.path, input('HEAD', item.path)]))}
  for (const path of ['lib/ediel/systemTestPackages.ts', 'lib/time/instantMicros.ts']) rootInputs[path] = input('HEAD', path)
  if (declarationGuardProfile) rootInputs[declarationGuardPath] = input('HEAD', declarationGuardPath)
  const historical = {kind: 'reconstructed_public_births', default_alias: 'BASE56',
    module_overrides: [{specifier: '@/lib/ediel/testing/agtEngine', path: producer, source: 'ROOT', revision: git('rev-parse', 'HEAD').trim(), ...rootInputs[producer]}],
    canonical_dependency_identity: identities,
    kernel_basis: {source_revision: adoptedRevision, path: kernel,
      historical_alias: 'BASE56', current_alias: 'ROOT', ...identities[kernel]},
    kernel_legacy_basis: {source_revision: adoptedRevision, path: kernelLegacy,
      historical_alias: 'BASE56', current_alias: 'ROOT', ...identities[kernelLegacy]},
    canonical_facade_basis: {source_revision: adoptedFacadeRevision, path: facade,
      historical_alias: 'BASE56', current_alias: 'ROOT', ...identities[facade]},
    public_creator_input: {source: 'BASE56', port: 'createEdielMessage', field: 'partyAddressId', when: 'historical_AGT_Z09_L7_before_INSERT',
      value_origin: 'existing_prospective_legacy_fixture_UUID', mutation: 'ONLY_partyAddressId',
      scope: 'one_exact_company_actor_profile_route_birth', restore: 'finally', authority: 'NO_authority_or_accepted_fact'}}
  receipt = {root_path: root, base_path: baseRoot, checkout_sha: git('rev-parse', 'HEAD').trim(), base_sha: baseRevision,
    required_input_paths: declared.root, required_base_input_paths: declared.base,
    root_source: {blobs: rootInputs}, base_source: {blobs: Object.fromEntries(dependencies.map(path => [path, identities[path].base]))},
    historical_source_basis: historical, current_source_basis: 'ROOT_only_no_legacy_hint_wrapper',
    current_database_basis: {kind: 'BASE56_repair_two_forwards_plus_delivered_reader_guard_closure', forwards: declared.reader, schema_path: 'supabase/schema.sql'},
    current_s01_source_install: {"donor_path": "supabase/migrations/20261023201053_ediel_s01_area_aggregate_identity.sql", "donor_sha256": "ae647d1d240a2e3cfa202906766eed3b13f6d5d15a0afd14885fe36b63da4a5d", source_schema_sha256: createHash('sha256').update(readFileSync(join(root, 'supabase/schema.sql'))).digest('hex'), "predecessor_definition_sha256": "11de04c3af4dd571693cfe8b249d3a30fc163848a78d1e7aee287ab3c093a7b6", "sql_sha256": "deafe7916db6e2c82f7c66cacc9560f1fd44d539e6a9129e115dce658864580b", "status": "PASS", "exit_code": 0},
    ...(declarationGuardProfile ? {current_dependency_executions: [{path: declarationGuardPath, ...rootInputs[declarationGuardPath], status: 'PASS', exit_code: 0}]} : {}),
    current_guard_result: {status: 'PASS', source_sha: git('rev-parse', 'HEAD').trim(), reader_function_names: fixtureGuardCounts.readers,
      helper_function_names: fixtureGuardCounts.functions, function_definitions: fixtureGuardCounts.functions + (collection15Profile ? 4 : collection12Profile ? 1 : 0),
      source_qualified_dependency_extensions: s01DependencyExtensions.map(item => ({...item, identity: [...item.identity]})),
      delivered_relation_objects: fixtureGuardCounts.relations, selected_logical_objects: fixtureGuardCounts.objects, mismatches: [], supplemental_donor_mismatches: [],
      source_schema_sha256: createHash('sha256').update(readFileSync(join(root, 'supabase/schema.sql'))).digest('hex')},
    current_api_schema_result: {status: 'PASS', source_sha: git('rev-parse', 'HEAD').trim(),
      rpc_paths: ['/rpc/ediel_read_prodat_h_accepted_original_v1', '/rpc/ediel_read_prodat_customer_masterdata_original_v1']},
    phases: Object.fromEntries(['current_guard_preparation', 'current_read_forwards', 'current_guard_qualification', 'current_api_schema'].map(name => [name, {status: 'PASS', exit_code: 0}]))}
  baseline = {receipt, identities}
})
beforeEach(() => {
  // Clone the graph together so tampering with an identity still changes its
  // receipt aliases, but cannot leak into another case. load() still reads disk.
  expect(git('rev-parse', 'HEAD').trim()).toBe(baseline.receipt.checkout_sha)
  const fixture = structuredClone(baseline)
  receipt = fixture.receipt
  identities = fixture.identities
  vi.stubEnv('GRIDEX_DB01_NATIVE_RECEIPT', receiptPath); vi.stubEnv('GRIDEX_NATIVE_STATUS', statusPath)
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'prior-unit-only'); vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'prior-unit-only')
})
afterEach(() => {vi.unstubAllEnvs(); vi.resetModules()})
afterAll(() => {rmSync(temp, {recursive: true, force: true})})
async function load(phase: 'historical' | 'current') {
  writeFileSync(receiptPath, JSON.stringify(receipt))
  vi.stubEnv('GRIDEX_DB01_NATIVE_PHASE', phase); vi.stubEnv('GRIDEX_DB01_SOURCE_ROOT', phase === 'historical' ? baseRoot : root)
  vi.resetModules()
  return (await import('../scripts/ediel-db01-current-native.config')).default
}

it.each(['historical', 'current'] as const)('admits only the declared %s aliases and exact historical/current kernel pair', async phase => {
  expect(identities[kernel].base).not.toEqual(identities[kernel].root)
  expect(identities[kernelLegacy].base).not.toEqual(identities[kernelLegacy].root)
  expect(identities[facade].base).toEqual(expectedBaseFacade)
  expect(identities[facade].root).toEqual(expectedCurrentFacade)
  expect(identities[facade].base).not.toEqual(identities[facade].root)
  const registry = 'lib/ediel/testing/agtRegistry.ts'
  expect(identities[registry].base).toEqual({'mode': '100644', 'git_blob_oid': 'cda67118a91ae5910b93ce9935341668a596671b', 'sha256': '08f9eb2894eccafe751ce2d332fd9fbc685ac66dbf6f0a442d0cbd4b83017996'})
  expect(identities[registry].root).toEqual({'mode': '100644', 'git_blob_oid': '14eaa44a57c6b3f69cdda4aa0920382f01523587', 'sha256': 'b201ea1263b77346d16ad8b5fd68840e682f00f765cf990f07776df5fa9c114a'})
  for (const path of dependencies.filter(path => path !== kernel && path !== kernelLegacy && path !== facade && path !== registry)) expect(identities[path].base).toEqual(identities[path].root)
  const config = await load(phase)
  expect(config.resolve?.alias).toContainEqual({find: '@', replacement: phase === 'historical' ? baseRoot : root})
})
it('rejects the pre-deadline kernel as the current root even with both previous identifiers', async () => {
  identities[kernel].root.git_blob_oid = '39708960746ca008cc2fcb389ddb7e799d00cb78'
  identities[kernel].root.sha256 = '607eae3480d5e4ce88949fd21a12475b17ed8e9f41c75e51706e20ff6acc3617'
  await expect(load('current')).rejects.toThrow('db01_native_exact_kernel_basis_required')
})
it.each(['mode', 'git_blob_oid', 'sha256'] as const)('refuses a changed kernel %s even with self-consistent forged receipt fields', async field => {
  identities[kernel].root[field] = field === 'mode' ? '100755' : 'f'.repeat(field === 'sha256' ? 64 : 40)
  await expect(load('current')).rejects.toThrow('db01_native_exact_kernel_basis_required')
})
it.each(['lib/ediel/systemTestPackages.ts', 'lib/time/instantMicros.ts'])('rejects a mismatched AGT dependency %s', async path => {
  const root = receipt.root_source as {blobs: Record<string, Input>}
  root.blobs[path] = {...root.blobs[path], sha256: '0'.repeat(64)}
  await expect(load('historical')).rejects.toThrow('db01_agt_support_source_changed')
})

it('binds distinct historical and current AGT registries', async () => {
  const pair = identities['lib/ediel/testing/agtRegistry.ts']
  expect(pair.base).toEqual({'mode': '100644', 'git_blob_oid': 'cda67118a91ae5910b93ce9935341668a596671b', 'sha256': '08f9eb2894eccafe751ce2d332fd9fbc685ac66dbf6f0a442d0cbd4b83017996'})
  expect(pair.root).toEqual({'mode': '100644', 'git_blob_oid': '14eaa44a57c6b3f69cdda4aa0920382f01523587', 'sha256': 'b201ea1263b77346d16ad8b5fd68840e682f00f765cf990f07776df5fa9c114a'})
  pair.root.sha256 = pair.base.sha256
  await expect(load('current')).rejects.toThrow('db01_native_BASE_canonical_dependency_mismatch')
})

it('pins the exact inbound successor and unchanged outbound producer bytes', () => {
  const revision = 'fec78f7bedd652fb00e58f929806d91c94593b63'
  expect(git('merge-base', '--is-ancestor', revision, 'HEAD')).toBe('')
  const successor = '9b36513071c82f6f645f496a45e9fb53637da212'
  expect(git('merge-base', '--is-ancestor', revision, successor + '^')).toBe('')
  expect(git('merge-base', '--is-ancestor', successor, 'HEAD')).toBe('')
  expect(input(revision, producer)).toEqual({mode:'100644', git_blob_oid:'0877d54985f0c06a8461e63c252a4658fb18174e', sha256:'e6565dd17fc6668974e1acf2305c894bff358ef3650bc97123246cad4d50f316'})
  expect(input(successor + '^', producer)).toEqual(input(revision, producer))
  expect(input(successor, producer)).toEqual({mode:'100644', git_blob_oid:'9b8488da0a2e5a38f25948529e5a092e0aa416ce', sha256:'4e6583ad2e18be4e368a5087dd9fa368fc54378ef6505938468a0aba11bad67b'})
  expect(input('HEAD', producer)).toEqual({'mode': '100644', 'git_blob_oid': 'f6043cabcabed22abc5f68a103fa873dc65e6a95', 'sha256': '88667a8e52f7ddee04ad5ccf81838a8c85e1567e73c48d9ada68f51c399cbfea'})
  const outboundCommand = git('show', successor + ':' + producer).split('\n').slice(630, 910).join('\n') + '\n'
  expect(git('show', 'HEAD:' + producer)).toContain(outboundCommand)
  expect(input(revision + '^', producer).git_blob_oid).toBe('eaf3f28312e2d90131c4edaae5ed2cb70823194e')
  for (const rev of [revision + '^', revision, successor + '^', successor]) {
    const outbound = git('show', rev + ':' + producer).split('\n').slice(0, 910).join('\n') + '\n'
    expect(createHash('sha256').update(outbound).digest('hex')).toBe('38c25e4496d00bf6c4fbe1e47af3c015f87349523d31eaea505166be57191c51')
  }
})

it.each([
  {git_blob_oid:'0877d54985f0c06a8461e63c252a4658fb18174e',sha256:'e6565dd17fc6668974e1acf2305c894bff358ef3650bc97123246cad4d50f316'},
  {mode:'100755'},
  {git_blob_oid:'eaf3f28312e2d90131c4edaae5ed2cb70823194e'},
  {sha256:'3bcda79a6daf7da078484dd814e939dea85e1f3f7cab9292ff0a1efc5e875cc6'},
  {git_blob_oid:'eaf3f28312e2d90131c4edaae5ed2cb70823194e',sha256:'3bcda79a6daf7da078484dd814e939dea85e1f3f7cab9292ff0a1efc5e875cc6'},
  {source:'BASE56'},
  {revision:baseRevision},
])('refuses mixed, pre-repair or unbound AGT producer evidence %j', async patch => {
  const basis = receipt.historical_source_basis as {module_overrides: Input[]}
  Object.assign(basis.module_overrides[0], patch)
  await expect(load('historical')).rejects.toThrow('db01_native_reconstructed_birth_basis_required')
})

it('refuses a different adopted revision and a changed non-kernel dependency', async () => {
  const basis = receipt.historical_source_basis as {kernel_basis: {source_revision: string}}
  basis.kernel_basis.source_revision = baseRevision
  await expect(load('current')).rejects.toThrow('db01_native_exact_kernel_basis_required')
  basis.kernel_basis.source_revision = adoptedRevision
  identities[dependencies[2]].root.sha256 = 'f'.repeat(64)
  await expect(load('current')).rejects.toThrow('db01_native_BASE_canonical_dependency_mismatch')
})
it('refuses changed historical kernel bytes without modifying the original source', async () => {
  const path = join(baseRoot, kernel), before = readFileSync(path)
  try {writeFileSync(path, Buffer.concat([before, Buffer.from('\nchanged')])); await expect(load('historical')).rejects.toThrow('db01_native_BASE_canonical_dependency_mismatch')}
  finally {writeFileSync(path, before)}
})

it.each(['mode', 'git_blob_oid', 'sha256'] as const)('refuses a forged legacy kernel %s even when both receipt copies agree', async field => {
  identities[kernelLegacy].root[field] = field === 'mode' ? '100755' : 'f'.repeat(field === 'sha256' ? 64 : 40)
  await expect(load('current')).rejects.toThrow('db01_native_exact_kernel_legacy_basis_required')
})
it.each(['path', 'source_revision', 'historical_alias', 'current_alias'] as const)('refuses a changed legacy basis %s', async field => {
  const historical = receipt.historical_source_basis as {kernel_legacy_basis: Record<string, unknown>}
  historical.kernel_legacy_basis[field] = field === 'source_revision' ? baseRevision : 'unqualified'
  await expect(load('current')).rejects.toThrow('db01_native_exact_kernel_legacy_basis_required')
})
it('refuses an absent legacy basis', async () => {
  delete (receipt.historical_source_basis as Record<string, unknown>).kernel_legacy_basis
  await expect(load('current')).rejects.toThrow('db01_native_exact_kernel_legacy_basis_required')
})
it('refuses changed historical legacy bytes and restores the original fixture', async () => {
  const path = join(baseRoot, kernelLegacy), before = readFileSync(path)
  try {writeFileSync(path, Buffer.concat([before, Buffer.from('\nchanged')])); await expect(load('historical')).rejects.toThrow('db01_native_BASE_canonical_dependency_mismatch')}
  finally {writeFileSync(path, before)}
})


// The changed facade has a separate, exactly adopted lineage. These operate
// on the real configuration admission, never a native execution receipt.
it.each(['absent', 'extra'] as const)('refuses %s canonical facade basis shape', async kind => {
  const historical = receipt.historical_source_basis as Record<string, unknown>
  if (kind === 'absent') delete historical.canonical_facade_basis
  else (historical.canonical_facade_basis as Record<string, unknown>).unqualified = true
  await expect(load('current')).rejects.toThrow('db01_native_exact_canonical_facade_basis_required')
})
it.each(['path', 'source_revision', 'historical_alias', 'current_alias'] as const)('refuses changed canonical facade basis %s', async field => {
  const historical = receipt.historical_source_basis as {canonical_facade_basis: Record<string, unknown>}
  historical.canonical_facade_basis[field] = field === 'source_revision' ? baseRevision : 'unqualified'
  await expect(load('current')).rejects.toThrow('db01_native_exact_canonical_facade_basis_required')
})
it.each(['mode', 'git_blob_oid', 'sha256'] as const)('refuses forged current facade %s with agreeing receipt copies', async field => {
  identities[facade].root[field] = field === 'mode' ? '100755' : 'f'.repeat(field === 'sha256' ? 64 : 40)
  await expect(load('current')).rejects.toThrow('db01_native_exact_canonical_facade_basis_required')
})
it.each(['mode', 'git_blob_oid', 'sha256'] as const)('refuses forged BASE facade %s with agreeing receipt copies', async field => {
  identities[facade].base[field] = field === 'mode' ? '100755' : 'f'.repeat(field === 'sha256' ? 64 : 40)
  await expect(load('historical')).rejects.toThrow('db01_native_exact_canonical_facade_basis_required')
})
it('refuses changed historical facade bytes and restores the original disposable fixture', async () => {
  const path = join(baseRoot, facade), before = readFileSync(path)
  try {writeFileSync(path, Buffer.concat([before, Buffer.from('\nchanged')])); await expect(load('historical')).rejects.toThrow('db01_native_BASE_canonical_dependency_mismatch')}
  finally {writeFileSync(path, before)}
})

// Execute each workflow's actual Python basis checks with declared inventory
// inputs. These are admission/refusal tests, never native execution receipts.
const changes = ['valid', 'kernel-mode', 'kernel-git_blob_oid', 'kernel-sha256',
  'legacy-mode', 'legacy-git_blob_oid', 'legacy-sha256', 'unchanged-sha256',
  'facade-mode', 'facade-git_blob_oid', 'facade-sha256',
  'facadeBase-mode', 'facadeBase-git_blob_oid', 'facadeBase-sha256',
  'facadeBasis-path', 'facadeBasis-source_revision', 'facadeBasis-historical_alias', 'facadeBasis-current_alias', 'facadeBasis-absent'] as const
it.each((['admission', 'qualification'] as const).flatMap(stage => changes.map(change => [stage, change] as const)))(
  'keeps workflow %s strict for %s across changed kernels and unchanged dependencies', (stage, change) => {
  const python = `import json,pathlib,subprocess,sys,textwrap
receipt=json.loads(sys.stdin.read())
workflow=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
stage=sys.argv[1]
if stage=='admission':
 code=textwrap.dedent('          kernel_path ='+workflow.split('          kernel_path =',1)[1].split('          receipt =',1)[0])
else:
 code=textwrap.dedent('          expected_kernel_basis='+workflow.split('          expected_kernel_basis=',1)[1].split("          if receipt.get('unrepaired_BASE_failure')",1)[0])
basis=receipt['historical_source_basis']
env={'subprocess':subprocess,'head':receipt['checkout_sha'],'baseline':receipt['base_source'],'current':receipt['root_source'],
 'canonical_dependencies':list(basis['canonical_dependency_identity']),'receipt':receipt,'basis':basis,
 'dependencies':set(basis['canonical_dependency_identity'])}
exec(compile(code,'<actual-workflow-basis-'+stage+'>','exec'),env)
if stage=='admission':print(json.dumps(env['canonical_facade_basis']))
`
  const declared = structuredClone(receipt) as typeof receipt
  if (change !== 'valid') {
    const [target, field] = change.split('-')
    const historical = declared.historical_source_basis as {canonical_dependency_identity: Record<string, {base: Input; root: Input}>;
      kernel_basis: {root: Input}; kernel_legacy_basis: {root: Input};
      canonical_facade_basis: {base: Input; root: Input} & Record<string, unknown>}
    if (target === 'facadeBasis') {
      if (field === 'absent') delete (historical as unknown as Record<string, unknown>).canonical_facade_basis
      else historical.canonical_facade_basis[field] = field === 'source_revision' ? baseRevision : 'unqualified'
    } else {
      const path = target === 'kernel' ? kernel : target === 'legacy' ? kernelLegacy
        : target === 'facade' || target === 'facadeBase' ? facade : dependencies[2]
      const side = target === 'facadeBase' ? 'base' : 'root'
      const inputs = declared[side === 'base' ? 'base_source' : 'root_source'] as {blobs: Record<string, Input>}
      const inputField = field as keyof Input
      const forged = inputField === 'mode' ? '100755' : 'f'.repeat(inputField === 'sha256' ? 64 : 40)
      inputs.blobs[path][inputField] = forged
      historical.canonical_dependency_identity[path][side][inputField] = forged
      if (target === 'kernel') historical.kernel_basis.root[inputField] = forged
      if (target === 'legacy') historical.kernel_legacy_basis.root[inputField] = forged
      if (target === 'facade' || target === 'facadeBase') historical.canonical_facade_basis[side][inputField] = forged
    }
  }
  const execute = () => {
    const output = execFileSync('python3', ['-c', python, stage], {cwd: root, input: JSON.stringify(declared), stdio: ['pipe', 'pipe', 'pipe']})
    if (stage === 'admission') {
      // Admission creates a fresh pinned receipt; it does not consume a
      // caller's basis. Qualification independently rejects forged copies.
      expect(JSON.parse(output.toString())).toEqual((receipt.historical_source_basis as Record<string, unknown>).canonical_facade_basis)
    }
    return output
  }
  if (change === 'valid' || (stage === 'admission' && change.startsWith('facadeBasis-'))) expect(execute, `${stage} actual source identities`).not.toThrow()
  else expect(execute, `${stage} refuses self-consistent ${change}`).toThrow()
})

// The actual e9 national case failed before legal/archive guards because its
// current reader RPC was absent from the reconstructed historical database.
it.each(['missing', 'failed', 'donor', 'schema', 'predecessor', 'sql'] as const)('refuses unqualified S01 read-side install %s despite clean guard counters', async shape => {
  const installed = receipt.current_s01_source_install as Record<string, unknown>
  if (shape === 'missing') delete receipt.current_s01_source_install
  if (shape === 'failed') installed.exit_code = 1
  if (shape === 'donor') installed.donor_sha256 = 'f'.repeat(64)
  if (shape === 'schema') installed.source_schema_sha256 = 'f'.repeat(64)
  if (shape === 'predecessor') installed.predecessor_definition_sha256 = 'f'.repeat(64)
  if (shape === 'sql') installed.sql_sha256 = 'f'.repeat(64)
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
})

it('refuses current native admission without qualified delivered reader dependencies', async () => {
  delete receipt.current_database_basis
  await expect(load('current')).rejects.toThrow('db01_native_current_reader_guard_basis_required')
})

it('refuses a dropped predecessor and a forged reader SQL identity', async () => {
  const basis = receipt.current_database_basis as {forwards: Array<Input & {path: string}>}
  const original = structuredClone(basis.forwards)
  basis.forwards.splice(0, 1)
  await expect(load('current')).rejects.toThrow('db01_native_current_reader_guard_basis_required')
  basis.forwards = original
  const reader = basis.forwards.find(item => item.path.endsWith('_ediel_prodat_customer_masterdata_original_read.sql'))!
  reader.sha256 = 'f'.repeat(64)
  const inputs = receipt.root_source as {blobs: Record<string, Input>}
  inputs.blobs[reader.path].sha256 = 'f'.repeat(64)
  await expect(load('current')).rejects.toThrow('db01_native_current_reader_guard_basis_required')
})
const u5CurrentForwardPaths = [
  'supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql',
  'supabase/migrations/20261021094313_ediel_swedish_utilts25a5_inbound_profile_supersession.sql',
] as const
it.each(u5CurrentForwardPaths)('refuses a missing whole U5 current forward %s', async path => {
  const basis = receipt.current_database_basis as {forwards: Array<Input & {path: string}>}
  basis.forwards = basis.forwards.filter(item => item.path !== path)
  await expect(load('current')).rejects.toThrow('db01_native_current_reader_guard_basis_required')
})
it.each(u5CurrentForwardPaths.flatMap(path => (['mode', 'git_blob_oid', 'sha256'] as const).map(field => ({path, field}))))(
  'refuses a forged U5 forward $field for $path even with matching receipt inputs', async ({path, field}) => {
    const basis = receipt.current_database_basis as {forwards: Array<Input & {path: string}>}
    const forward = basis.forwards.find(item => item.path === path)!
    forward[field] = field === 'mode' ? '100755' : 'f'.repeat(field === 'sha256' ? 64 : 40)
    const inputs = receipt.root_source as {blobs: Record<string, Input>}
    inputs.blobs[path][field] = forward[field]
    await expect(load('current')).rejects.toThrow('db01_native_current_reader_guard_basis_required')
  })
it('refuses reversed U5 registry and inbound-selector forward order', async () => {
  const basis = receipt.current_database_basis as {forwards: Array<Input & {path: string}>}
  const registryIndex = basis.forwards.findIndex(item => item.path === u5CurrentForwardPaths[0])
  const inboundIndex = basis.forwards.findIndex(item => item.path === u5CurrentForwardPaths[1])
  ;[basis.forwards[registryIndex], basis.forwards[inboundIndex]] = [basis.forwards[inboundIndex], basis.forwards[registryIndex]]
  await expect(load('current')).rejects.toThrow('db01_native_current_reader_guard_basis_required')
})
it.each(['helper_function_names', 'function_definitions'] as const)('refuses a changed exact guard counter %s', async field => {
  const guard = receipt.current_guard_result as Record<string, unknown>
  const incomplete = collection15Profile && field === 'function_definitions' ? [549, 550, 551, 552, 554] : []
  for (const count of [373, 376, 378, declarationGuardProfile ? 383 : 384, ...incomplete]) {
    guard[field] = count
    await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
  }
})
it.each(['missing', 'removed', 'body', 'identity', 'extra'] as const)('refuses an unqualified S01 dependency extension %s despite exact counters', async shape => {
  const guard = receipt.current_guard_result as Record<string, unknown>
  const extensions = guard.source_qualified_dependency_extensions as Array<{name: string; identity: string[]; body_sha256: string}>
  if (shape === 'missing') delete guard.source_qualified_dependency_extensions
  if (shape === 'removed') extensions.pop()
  if (shape === 'body') extensions[0].body_sha256 = 'f'.repeat(64)
  if (shape === 'identity') extensions[0].identity[2] = 'wrong_signature()'
  if (shape === 'extra') extensions.push({name: 'gridex_utilts_binding.unqualified_extra_v1', identity: ['gridex_utilts_binding', 'FUNCTION', 'unqualified_extra_v1()'], body_sha256: 'f'.repeat(64)})
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
})
it.each(['current_guard_preparation', 'current_read_forwards', 'current_guard_qualification', 'current_api_schema'])('refuses failed or unexecuted actual current phase %s', async name => {
  const phases = receipt.phases as Record<string, {status: string; exit_code: number | null}>
  phases[name] = {status: 'NOT_RUN', exit_code: null}
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
  phases[name] = {status: 'FAIL', exit_code: 1}
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
})
it('does not use a guard result for another source or a different schema', async () => {
  const result = receipt.current_guard_result as Record<string, unknown>
  result.source_sha = baseRevision
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
  result.source_sha = git('rev-parse', 'HEAD').trim(); result.source_schema_sha256 = 'f'.repeat(64)
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
})

it.each(['classification', 'current'] as const)('qualifies functions, ACLs and delivered objects for the %s profile', profile => {
  const fixtureRoot = join(temp, 'qualified-contrl')
  mkdirSync(join(fixtureRoot, 'supabase'), {recursive: true})
  const priorSchema = git('show', `${classificationCapture}:supabase/schema.sql`)
  const schema = profile === 'classification' ? Buffer.from(priorSchema) : readFileSync(join(root, 'supabase/schema.sql'))
  const isDeclarationGuardProfile = profile === 'current' && declarationGuardProfile
  writeFileSync(join(fixtureRoot, 'supabase/schema.sql'), schema)
  const predecessor = join(fixtureRoot, 'supabase/schema.predecessor.sql')
  writeFileSync(predecessor, priorSchema)
  const currentReceipt = structuredClone(receipt) as {
    root_source: {blobs: Record<string, {sha256: string}>}
  }
  currentReceipt.root_source.blobs['supabase/schema.sql'].sha256 = createHash('sha256').update(schema).digest('hex')
  writeFileSync(receiptPath, JSON.stringify(currentReceipt))
  const python = String.raw`import os,pathlib,subprocess,sys,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]
e={}
exec(textwrap.dedent(s).split('mode=sys.argv[1]',1)[0],e)
guard_profile=sys.argv[1] in ('1','2','3','4','5','6','7','8','9','10','11','12','13','14','15')
bgm_profile=sys.argv[1] in ('2','3','4','5','6','7','8','9','10','11','12','13','14','15')
s1_profile=sys.argv[1] in ('4','5','6','7','8','9','10','11','12','13','14','15')
z02_profile=sys.argv[1] in ('5','6','7','8','9','10','11','12','13','14','15')
reception_profile=sys.argv[1] in ('6','7','8','9','10','11','12','13','14','15')
basis_profile=sys.argv[1] in ('7','8','9','10','11','12','13','14','15')
recipient_profile=sys.argv[1] in ('8','9','10','11','12','13','14','15')
corrected_profile=sys.argv[1] in ('9','10','11','12','13','14','15')
replies_profile=sys.argv[1] in ('10','11','12','13','14','15')
collection11_profile=sys.argv[1] in ('11','12','13','14','15')
collection12_profile=sys.argv[1] in ('12','13','14','15')
collection13_profile=sys.argv[1] in ('13','14','15')
collection14_profile=sys.argv[1] in ('14','15')
collection15_profile=sys.argv[1]=='15'
assert e['z02_readable_schema'] is z02_profile
assert e['supply_reception_schema'] is reception_profile
assert e['registered_basis_schema'] is basis_profile
assert e['wrong_recipient_schema'] is recipient_profile
assert e['corrected_sources_schema'] is corrected_profile
assert e['reply_routes_schema'] is replies_profile
assert e['collection11_schema'] is collection11_profile
assert e['collection12_schema'] is collection12_profile
assert e['collection13_schema'] is collection13_profile
assert e['collection14_schema'] is collection14_profile
assert e['collection15_schema'] is collection15_profile
assert e['utilts_missing_bgm_schema'] is bgm_profile
assert e['price_series_inspection_schema'] is (sys.argv[1] in ('3','4','5','6','7','8','9','10','11','12','13','14','15'))
assert e['s1_identity_schema'] is s1_profile
functions,relations,objects,readers=(549,22,1223,312) if collection15_profile else (517,22,1151,301) if collection14_profile else (515,22,1145,300) if collection13_profile else (491,22,1097,289) if collection12_profile else (476,22,1065,282) if collection11_profile else (423,22,953,265) if replies_profile else (420,22,947,262) if corrected_profile else (414,22,935,259) if recipient_profile else (409,22,925,255) if basis_profile else (395,22,893,241) if reception_profile else (390,22,883,240) if z02_profile else (389,22,881,239) if s1_profile else (386,22,875,236) if bgm_profile else (384,22,871,235) if guard_profile else (383,18,864,235)
assert e['declaration_guard_schema'] is guard_profile
# Require each approved overload by signature, including the original versions.
overloads={}
if collection12_profile:
 overloads['gridex_ack_authority.prodat_physical_source_projection_version_v1']={
  'prodat_physical_source_projection_version_v1()','prodat_physical_source_projection_version_v1(text)'}
if collection15_profile:
 overloads['gridex_utilts_issuer.read_v1']={'read_v1(uuid, uuid)','read_v1(uuid, uuid, text)'}
 overloads['gridex_ack_authority.read_outbound_originals_v1']={
  'read_outbound_originals_v1(uuid, text)','read_outbound_originals_v1(uuid, text, uuid)'}
 overloads['gridex_utilts_binding.stored_contract_tokens_v1']={
  'stored_contract_tokens_v1(uuid, uuid, text)','stored_contract_tokens_v1(uuid, uuid, text, boolean)'}
assert len(e['reader_names'])==readers and len(e['relation_keys'])==relations and len(e['names'])==functions
assert len(e['function_keys'])==functions+len(overloads)
signatures={}
for key in e['function_keys']:signatures.setdefault(key[0]+'.'+key[2].split('(')[0],set()).add(key[2])
assert {name:keys for name,keys in signatures.items() if len(keys)>1}==overloads
assert len(e['canonical_selection'])==objects
assert e['sha'](e['json'].dumps(e['canonical_selection'],sort_keys=True,separators=(',',':'))) == sys.argv[2]
assert 'gridex_ediel_transport.accepted_source_projection_current_v1' in e['reader_names']
expected=e['expected']; compare=e['logical_mismatches']
assert len(e['s01_dependency_extensions'])==4
for dependency in e['s01_dependency_extensions']:
 assert tuple(dependency['identity']) in e['function_keys']
 assert dependency['name'] in e['names']
assert compare(dict(expected))==[]
keys=[('gridex_ediel_source_rules','FUNCTION','pack_superseded_by_swedish_utilts25a5_v1(text, text, text, text, date)'),
 ('gridex_ediel_source_rules','FUNCTION','pack_effective_v1(uuid, text, date)'),
 ('public','FUNCTION','gridex_bind_inbound_ediel_rule_pack_evidence()'),
 ('gridex_ediel_technical_ack','FUNCTION','require_contrl_v1(public.ediel_messages)'),
 ('public','FUNCTION','ediel_read_prodat_h_accepted_original_v1(uuid, uuid, uuid)'),
 ('public','ACL','FUNCTION ediel_read_prodat_h_accepted_original_v1(p_company_id uuid, p_message_id uuid, p_actor_user_id uuid)'),
 ('gridex_customer_masterdata','CONSTRAINT','preparations customer_masterdata_preparation_actor_operation_key'),
 ('gridex_customer_masterdata','FK CONSTRAINT','preparations preparations_cancellation_origin_id_fkey'),
 ('gridex_ediel_header_negative_birth','ROW SECURITY','receipts'),
 ('public','TRIGGER','ediel_messages assigned_prodat_negative_original_immutable'),
 ('gridex_ediel_transport','FUNCTION','accepted_source_projection_current_v1(public.ediel_messages)'),
 ('gridex_ediel_transport','ACL','FUNCTION accepted_source_projection_current_v1(p_message public.ediel_messages)'),
 ('gridex_e66_intake','FUNCTION','billing_calendar_member_hash_v1(public.billing_underlays)'),
 ('gridex_e66_intake','FUNCTION','request_upgrade_state_v1(uuid)')]
keys += [tuple(item['identity']) for item in e['s01_dependency_extensions']]
extension_names={item['name'] for item in e['s01_dependency_extensions']}
extension_acl_keys=[key for key in e['function_acl_keys'] if key[0]+'.'+key[2][9:].split('(')[0] in extension_names]
assert len(extension_acl_keys)==4
keys += extension_acl_keys
for key in keys:
 assert key in expected
 actual=dict(expected);del actual[key];assert compare(actual),('missing',key)
 actual=dict(expected);actual[key]+='\nchanged logical guard';assert compare(actual),('changed',key)
if guard_profile:
 prior=e['blocks'](pathlib.Path(sys.argv[3]).read_text())
 ns='gridex_customer_masterdata'
 table_acl=(ns,'ACL','TABLE declaration_write_scopes')
 new_keys=set(e['declaration_guard_relations'])|{(ns,'ACL','FUNCTION reject_overlapping_declaration_v1()'),
    (ns,'FUNCTION','reject_overlapping_declaration_v1()')}
 assert len(new_keys)==6 and table_acl not in expected
 # The live upgrade adds exactly those objects; the collector pins missing direct
 # table ACL as well. No forged changes to other catalog entries are accepted.
 before={key:value for key,value in prior.items() if key[0]==ns}
 after={key:value for key,value in expected.items() if key[0]==ns}
 if corrected_profile:
  # 20261230000000 changes this schema after the declaration guard forward. The modelled live delta is that of the capture
  # before it, which differs from ROOT in exactly these objects. The pinned earlier guard body is accepted, the ROOT body is not.
  captured=e['blocks'](subprocess.check_output(['git','show','bf081848c841b1a5590c99a1f14ebb4c49fd70d2:supabase/schema.sql'],text=True))
  current=after
  after={key:value for key,value in captured.items() if key[0]==ns}
  assert {key for key in set(after)|set(current) if after.get(key)!=current.get(key)}==set([('gridex_customer_masterdata', 'FUNCTION', 'declaration_at_v1(uuid, uuid, text, timestamp with time zone)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'replaced_from_v1(uuid)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'stopped_from_v1(uuid)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'sent_basis_v1(gridex_customer_masterdata.preparations, public.ediel_messages)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION declaration_at_v1(c uuid, customer uuid, env text, at timestamp with time zone)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION replaced_from_v1(p_declaration uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION stopped_from_v1(p_declaration uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION sent_basis_v1(p gridex_customer_masterdata.preparations, m public.ediel_messages)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'reject_overlapping_declaration_v1()'),
 ('gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'require_current_v1(uuid, uuid, uuid, text)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'bind_original_v1()'),
 ('gridex_customer_masterdata', 'FUNCTION', 'prelock_message_v1(uuid, uuid)'),
 ])
  assert all(key not in after for key in [('gridex_customer_masterdata', 'FUNCTION', 'declaration_at_v1(uuid, uuid, text, timestamp with time zone)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'replaced_from_v1(uuid)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'stopped_from_v1(uuid)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'sent_basis_v1(gridex_customer_masterdata.preparations, public.ediel_messages)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION declaration_at_v1(c uuid, customer uuid, env text, at timestamp with time zone)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION replaced_from_v1(p_declaration uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION stopped_from_v1(p_declaration uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION sent_basis_v1(p gridex_customer_masterdata.preparations, m public.ediel_messages)'),
 ])
 if s1_profile:
  # S1-E (PR #1331, 20261208560000) changes basis_v1 in ROOT; the live declaration-guard forward does not touch it,
  # so the modelled live delta keeps its predecessor body. Exactly this one key, and it must really differ.
  basis=(ns,'FUNCTION','basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)')
  assert basis in before and after[basis]!=before[basis]
  assert sorted(k for k in set(before)|set(after) if before.get(k)!=after.get(k) and k not in new_keys)==[basis]
  after[basis]=before[basis]
 qualify_delta=e['qualify_declaration_guard_delta']
 qualify_delta(before,after)
 if corrected_profile:
  guard_body=('gridex_customer_masterdata', 'FUNCTION', 'reject_overlapping_declaration_v1()')
  for drift in (expected[guard_body],after[guard_body]+'\n'):
   try:qualify_delta(before,{**after,guard_body:drift})
   except RuntimeError:pass
   else:raise AssertionError('unpinned declaration guard body')
  # The ROOT body is a step of its own: only over exactly the body of the forward, and with no other effect.
  import copy,tempfile,types
  installed={**{key:value for key,value in expected.items() if key[0]==ns},guard_body:captured[guard_body]}
  settled={**installed,guard_body:expected[guard_body]}
  acl=(ns,'ACL','FUNCTION reject_overlapping_declaration_v1()')
  def install(states,code=0,databases=('same','same')):
   with tempfile.TemporaryDirectory() as folder:
    calls=[];answers=iter(zip(states,databases));kept=e['receipt']
    names=['receipt','private','receipt_path','observe','subprocess'];saved={name:e[name] for name in names}
    def execute(args,**options):calls.append(options['input'].decode());return types.SimpleNamespace(returncode=code)
    e.update(receipt={**copy.deepcopy(kept),'checkout_sha':'0'*40},private=pathlib.Path(folder),receipt_path=pathlib.Path(folder)/'receipt.json',
     observe=lambda:next(answers),subprocess=types.SimpleNamespace(run=execute))
    schemas=set(e['schemas'])
    try:
     try:e['apply_current_declaration_guard_body']();error=None
     except (RuntimeError,SystemExit) as problem:error=str(problem)
     assert set(e['schemas'])==schemas
     return error,calls,e['receipt'].get('current_declaration_guard_body')
    finally:e.update(saved)
  error,calls,record=install([installed,settled])
  assert error is None and calls==['BEGIN;\n'+expected[guard_body].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)+'\nCOMMIT;\n']
  # The final qualification of the workflow accepts exactly this record.
  workflow=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
  assert record=={'identity':list(guard_body),'before_sha256':e['sha'](captured[guard_body]),'sql_sha256':e['sha'](calls[0]),'exit_code':0,'status':'PASS',
   'source_sha':'0'*40,'source_schema_sha256':e['sha'](e['schema_source']),'after_sha256':e['sha'](expected[guard_body])}
  final=workflow.split("if declaration_guard_body!={",1)[1].split("}:",1)[0]
  for name in ('before_sha256','sql_sha256','after_sha256'):assert "'"+name+"':'"+record[name]+"'" in final,name
  absent={key:value for key,value in installed.items() if key!=guard_body}
  for states in ([absent,settled],[settled,settled],[{**installed,guard_body:captured[guard_body]+'\n'},settled]):
   error,calls,record=install(states);assert 'unqualified predecessor' in error and calls==[] and record is None
  for later in (installed,{**settled,acl:'GRANT ALL'},{**settled,(ns,'FUNCTION','unexpected_v1()'):'x'},{**settled,guard_body:expected[guard_body]+'\n'},{key:value for key,value in settled.items() if key!=acl}):
   error,calls,record=install([installed,later]);assert 'differs from the exact ROOT replacement' in error and record['status']=='EXECUTED_UNQUALIFIED'
  error,calls,record=install([installed,settled],databases=('same','other'));assert 'identity changed' in error and record['status']=='EXECUTED_UNQUALIFIED'
  error,calls,record=install([installed,settled],code=3);assert error=='3' and record['status']=='FAIL'
 for key in new_keys:
  actual=dict(after);del actual[key]
  try:qualify_delta(before,actual)
  except RuntimeError:pass
  else:raise AssertionError(('missing declaration guard',key))
 for key in [(ns,'FUNCTION','unexpected_v1()'),(ns,'POLICY','declaration_write_scopes unexpected'),table_acl]:
  actual={**after,key:'unexpected additional object'}
  try:qualify_delta(before,actual)
  except RuntimeError:pass
  else:raise AssertionError(('extra declaration guard drift',key))
 assert compare({**expected,table_acl:'unexpected app ACL'})
 for key in new_keys:
  assert compare({**expected,key:expected[key]+'\nchanged guard object'})
dependency_fingerprint=e['dependency_catalog_fingerprint']
baseline_dependency_hash=dependency_fingerprint(expected)
assert baseline_dependency_hash==('c3330bc7511214f1e6e56e9d41d58a5581cdd680705c0236fe839f36020a0d41' if collection15_profile
 else '03e58bab8ebc81626bacd12b8a5f6d05df0f0a791e83f21634e658951000b2c3' if collection14_profile
 else '9d45a84c1e6a2ddf653e3131670a22f3f425a512d89be3fb9886d31506a40360' if collection13_profile
 else 'd361e2abad5336de57313ae7d082b48ace6501483598d10d9deccf0bef0378fc')
rejection_table=e['e50_rejection_table']
assert rejection_table in e['e66_dependency_keys']
old_table=expected[rejection_table].replace(", 'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION'::text",'')
assert old_table!=expected[rejection_table]
before_15=dict(expected)
if collection15_profile:
 # Only these three additional rejection reasons differ from the collection 14 table.
 reasons=", 'UTILTS_DGI_OBJECT_NOT_ASSIGNED'::text, 'UTILTS_DGI_PRODUCT_NOT_ASSIGNED'::text, 'UTILTS_DGI_PERIOD_NOT_ASSIGNED'::text"
 assert before_15[rejection_table].count(reasons)==1
 before_15[rejection_table]=before_15[rejection_table].replace(reasons,'')
 assert dependency_fingerprint(before_15)=='03e58bab8ebc81626bacd12b8a5f6d05df0f0a791e83f21634e658951000b2c3'
 old_table=old_table.replace(reasons,'')
before_14=dict(before_15)
if collection14_profile:
 # Exactly the two reasons for a number that the same sender has already used differ from the preceding capture.
 reasons=", 'UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE'::text, 'UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE'::text"
 assert before_14[rejection_table].count(reasons)==1
 before_14[rejection_table]=before_14[rejection_table].replace(reasons,'')
 assert dependency_fingerprint(before_14)=='9d45a84c1e6a2ddf653e3131670a22f3f425a512d89be3fb9886d31506a40360'
 old_table=old_table.replace(reasons,'')
before_13=dict(before_14)
if collection13_profile:
 # Exactly two things differ from the preceding capture: the reason for an unknown metering point, and the schema access of the retention owner.
 reason=", 'UTILTS_E66_UNKNOWN_METERING_POINT'::text";usage=('-','ACL','SCHEMA gridex_utilts_binding')
 assert before_13[rejection_table].count(reason)==1
 assert before_13.pop(usage)=='GRANT USAGE ON SCHEMA gridex_utilts_binding TO gridex_ediel_retention_owner;'
 before_13[rejection_table]=before_13[rejection_table].replace(reason,'')
 assert dependency_fingerprint(before_13)=='d361e2abad5336de57313ae7d082b48ace6501483598d10d9deccf0bef0378fc'
 old_table=old_table.replace(reason,'')
assert dependency_fingerprint({**before_13,rejection_table:old_table})=='a56a7e63de431736817f8d6eeef761b1ef2b79088ae6a8f2cbf91e6d8c3e3609'
for key in e['e66_dependency_keys']:
 actual=dict(expected);actual[key]=(actual.get(key) or '')+'\nchanged exact E66 dependency'
 assert dependency_fingerprint(actual)!=baseline_dependency_hash,('changed E66 dependency',key)
# Framing normalization never erases an actual function/constraint/ACL body.
assert e['blocks']('\n--\n-- Name: t; Type: TABLE; Schema: s; Owner: -\n--\nCREATE TABLE s.t(id uuid);\n--\n-- PostgreSQL database dump complete\n--\n\\unrestrict random\n')=={('s','TABLE','t'):'CREATE TABLE s.t(id uuid);'}
`
  const isUtiltsMissingBgmProfile = profile === 'current' && utiltsMissingBgmProfile
  const isPriceSeriesInspectionProfile = profile === 'current' && priceSeriesInspectionSchemas.includes(currentFixtureSchemaSha)
  const isS1IdentityProfile = profile === 'current' && s1IdentityProfile
  // c34f39df (20261222050000) changes one guard body, assess_recovery_source_v1, among the same 881 identities.
  // 3f59de29 (20261223340000) changes one more of them, selection_v1.
  const isCollection15Profile = profile === 'current' && collection15Profile
  const isCollection14Profile = profile === 'current' && collection14Profile
  const isCollection13Profile = profile === 'current' && collection13Profile
  const isCollection12Profile = profile === 'current' && collection12Profile
  const isCollection11Profile = profile === 'current' && collection11Profile
  const isReplyRoutesProfile = profile === 'current' && replyRoutesProfile
  const isCorrectedSourcesProfile = profile === 'current' && correctedSourcesProfile
  const isWrongRecipientProfile = profile === 'current' && wrongRecipientProfile
  const isRegisteredBasisProfile = profile === 'current' && registeredBasisProfile
  const isSupplyReceptionProfile = profile === 'current' && supplyReceptionProfile
  const isZ02ReadableProfile = profile === 'current' && z02ReadableProfile
  const expectedDigest = isCollection15Profile ? collection15Catalog
    : isCollection14Profile ? collection14Catalog
    : isCollection13Profile ? collection13Catalog
    : isCollection12Profile ? collection12Catalog
    : isCollection11Profile ? collection11Catalog
    : isReplyRoutesProfile ? replyRoutesCatalog
    : isCorrectedSourcesProfile ? correctedSourcesCatalog
    : isWrongRecipientProfile ? wrongRecipientCatalog
    : isRegisteredBasisProfile ? registeredBasisCatalog
    : isSupplyReceptionProfile ? supplyReceptionCatalog
    : isZ02ReadableProfile ? z02ReadableCatalog
    : profile === 'current' && ['3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1'].includes(currentFixtureSchemaSha)
    ? '1ad4e5b1cfc991a46a4f961d8cddfaace1c2c466bed6d367d802bc44d8de7662'
    : profile === 'current' && currentFixtureSchemaSha === 'c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa'
    ? '122693569db59612d576da5694158fa8bf148dd6c6a5f342abd98ae521ef5bf5'
    : profile === 'current' && ['98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546'].includes(currentFixtureSchemaSha)
    ? '11e53c32ffbe53680c7c89caa19728c021bb706e3617825e2779429c53ca96a8'
    : profile === 'current' && ['de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c'].includes(currentFixtureSchemaSha)
    ? 'db0f575273e501c839e4374c1c5377d5dafb1bb511c056bc78bedfaf8ae5bee7'
    : profile === 'current' && currentFixtureSchemaSha === '9503280fe5aa967f69564860efa7f3837e58d4ab42274d585f2692717cd69f78'
    ? 'e8a5b51d921975af45376ee23b2570f8c57777b267af204f240d06b9cb2ed153'
    : isS1IdentityProfile ? ([s4RestGuardSchema, '8bbba44ecf40ae63120ba137a69528bd7b02e9531b38582eccad6c5cb9b769e3', '1292d63f06d4fdeb63f855a87facf773510aa5ba94c216eb2c2a2b7919838a7f', 'ec8a1562fe5882c22bccbefc74edfb2f4c6283dba04ef73adfb16de4241b78e0', '89d6e0eaba76822b8d10d4c9b9babaf95923b5a902f30af9e6e2bb7e84bfe806', 'fc324c3dcc7be3d1e1bdfbcdb8879841ffca67bc96ebe3e84d63c43580c06ba0', '08bc56d564ed5579cc67695b61624fcd1a11c3a39293a1a3019e0182223e92f9','8a69196cd3b4c62ad1da2f8c0d71f2aa95b7974b7b93aef92d3c558b088eca48','88f2eaa09cfdbfad0f275733c5de8cd7661c3a5aea4b39aea8aae6c19977db39','92e5d186069b92c1514d87caa595ed029e02e1b25a0ab28b28202ee71a077b6e','4871ff7aca4a210d1a36e816e0399becef5c289e6bf50ed5d27cd971701e72cd','d575858829cf3fb024e0f0a0b493d88a39b9e6d0df615d8415e523b1e54ad504','d2c01e0d262bb82bec3fdb76b5b7959393c5c98df12826cdf8488df019e2239d','9b1839478838f131dc91671f1e193456f1cd28383e6c4115e96c36d34e27e66a','7ee83e7f7f692930114950b87918d567654f81c9d97c6c95754cabcbba2dc01f'].includes(currentFixtureSchemaSha) ? s4RestGuardCatalog : s1IdentityCatalog) : isPriceSeriesInspectionProfile ? priceSeriesInspectionCatalog : isUtiltsMissingBgmProfile ? utiltsMissingBgmCatalog : isDeclarationGuardProfile ? declarationGuardCatalog : '0714eb147c780d42def94a9d2b9cea7de1d80e5009091e7a7c727f81e0c1c430'
  expect(() => execFileSync('python3', ['-c', python, isCollection15Profile ? '15' : isCollection14Profile ? '14' : isCollection13Profile ? '13' : isCollection12Profile ? '12' : isCollection11Profile ? '11' : isReplyRoutesProfile ? '10' : isCorrectedSourcesProfile ? '9' : isWrongRecipientProfile ? '8' : isRegisteredBasisProfile ? '7' : isSupplyReceptionProfile ? '6' : isZ02ReadableProfile ? '5' : isS1IdentityProfile ? '4' : isPriceSeriesInspectionProfile ? '3' : isUtiltsMissingBgmProfile ? '2' : isDeclarationGuardProfile ? '1' : '0', expectedDigest, predecessor], {cwd: root, env: {...process.env, CURRENT_ROOT: fixtureRoot,
    GRIDEX_DB01_NATIVE_RECEIPT: receiptPath}, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('pins the ACK selector and exact Z04 UTC setting by schema among the 881 DB01 guard identities', {timeout: 180_000}, () => {
  if (!['de11cac777e8df22ac1ce409b3efb0641ef3ce030b37f65cf8c8ea34f4148773','b6a953dfa70ccba99c3db68a22d75bfd1e7ea9479aad6385ed0e308ffff33573','df15c43210d1b8a1ff195fa95a4e59e2823286723836accbb9460d7398369c3b','65c6e895b21c98225712936951e642fc374198e8044decad3db8475bf3cbf177','7a1ba30e395041b0e3a98c04703f16f1d644897c1eb111f4ba87d21c83c21fd6','23fa2488e4dda2f94e17e66542dfb505a1790d08afe3a4d20d84d35c6365b2f2','d29add1353ca888def181dad565ccd4aca97a2f65e84052b5bb22511a2800a83','06ac24eef732247727011b7ce40846effe4154097d86d16088a9844bc863b403','2093d5ace7318707cf6b2bb55d419f10ddc1e2df64efe7f2336ee4da17d86f7c','98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1'].includes(currentFixtureSchemaSha)) return
  const python = String.raw`import hashlib,json,os,pathlib,re,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','027852d54a8e4c2f721e84c3e1908a4c59a84d07:supabase/schema.sql'],text=True))
last15=run(pathlib.Path('supabase/schema.sql').read_bytes().decode())
with_collection15=last15['sha'](last15['schema_source'])=='35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1'
# Every pin below still holds for the preceding capture. What 35ac86e8 changes in it is pinned last, body by body.
newest=run(subprocess.check_output(['git','show','622c87bec9c242dc7394845c72016455ac6239ed:supabase/schema.sql']).decode()) if with_collection15 else last15
assert not with_collection15 or newest['sha'](newest['schema_source'])=='46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84'
with_collection14=newest['sha'](newest['schema_source'])=='46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84'
# Every pin below still holds for the preceding capture. What 46c086d9 changes in it is pinned last, body by body.
latest=run(subprocess.check_output(['git','show','cc4ca34bef1679606aaa581ab24a6e8c91f35a8a:supabase/schema.sql']).decode()) if with_collection14 else newest
assert not with_collection14 or latest['sha'](latest['schema_source'])=='256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5'
with_collection13=latest['sha'](latest['schema_source'])=='256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5'
# Every pin below still holds for the preceding capture. What 256f9fae changes in it is pinned last, body by body.
current=run(subprocess.check_output(['git','show','2b855cb63a6cb7a9f8827efe369235eec9434ad4:supabase/schema.sql']).decode()) if with_collection13 else latest
assert not with_collection13 or current['sha'](current['schema_source'])=='3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1'
with_collection12=current['sha'](current['schema_source'])=='3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1'
# Every pin below still holds for the preceding capture. What 3ebb69f0 changes in it is pinned last, body by body.
new=run(subprocess.check_output(['git','show','1111a6b39027afdbb3a437273182f6a3c5272e51:supabase/schema.sql'],text=True)) if with_collection12 else current
assert not with_collection12 or new['sha'](new['schema_source'])=='ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a'
with_readable=new['sha'](new['schema_source']) in ('efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1',)
readable=('gridex_received_sources', 'FUNCTION', 'z02_readable_wire_v1(text)')
readable_acl=('gridex_received_sources', 'ACL', 'FUNCTION z02_readable_wire_v1(p_raw text)')
readable_name='gridex_received_sources.z02_readable_wire_v1'
core=('gridex_received_sources', 'FUNCTION', 'z02_core_wire_v1(text)')
readers=[('gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_wire_v1(text, text, jsonb)'),
  ('gridex_ediel_inbound_context', 'FUNCTION', 'derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'),
  ('gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'),
 ]
with_reception=new['sha'](new['schema_source']) in ('1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
reception_new=[('gridex_service_permission', 'FUNCTION', 'message_may_have_left_v1(uuid, uuid)'),
 ('gridex_service_permission', 'FUNCTION', 'termination_refused_v1(gridex_service_permission.origins)'),
 ('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'),
 ('gridex_service_permission', 'FUNCTION', 'z13_sites_covered_v1(public.ediel_service_assignments, public.metering_permissions)'),
 ('gridex_received_sources', 'FUNCTION', 'committed_supply_receptions_v1(uuid, uuid)'),
 ]
reception_acl=[('gridex_service_permission', 'ACL', 'FUNCTION message_may_have_left_v1(p_company_id uuid, p_message_id uuid)'),
 ('gridex_service_permission', 'ACL', 'FUNCTION termination_refused_v1(o gridex_service_permission.origins)'),
 ('gridex_service_permission', 'ACL', 'FUNCTION z13_covering_v1(a public.ediel_service_assignments, p public.metering_permissions)'),
 ('gridex_service_permission', 'ACL', 'FUNCTION z13_sites_covered_v1(a public.ediel_service_assignments, p public.metering_permissions)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION committed_supply_receptions_v1(p_company_id uuid, p_message_id uuid)'),
 ]
reception_changed=[('gridex_ediel_ack_guide', 'FUNCTION', 'require_before_prodat_scope_v1(public.ediel_messages)'),
 ('gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'),
 ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'),
 ('public', 'FUNCTION', 'ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid, uuid, text)'),
 ('gridex_service_permission', 'FUNCTION', 'context_source_base_v1(uuid, uuid, uuid, bigint, text, uuid)'),
 ('gridex_service_permission', 'FUNCTION', 'require_original_source_current_v1(uuid, uuid)'),
 ]
with_basis=new['sha'](new['schema_source']) in ('86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
# In installation order. basis_writer_only belongs to the writer closure, not to the guards.
basis_keys=[('gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_point_direction_v1(public.metering_points, public.customer_contracts)'),
 ('gridex_supply_rescission', 'FUNCTION', 'calendar_cutoff_v1(timestamp with time zone, timestamp with time zone)'),
 ('gridex_supply_rescission', 'FUNCTION', 'original_may_be_sent_v1(gridex_supply_rescission.outbound_operations, boolean)'),
 ('gridex_brp_sources', 'FUNCTION', 'registry_basis_v1(uuid, text, text, text, text, timestamp with time zone, uuid)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'),
 ('public', 'FUNCTION', 'gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date)'),
 ('gridex_supply_rescission', 'FUNCTION', 'termination_blocks_v1(gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'FUNCTION', 'registered_source_v1(gridex_supply_rescission.artifacts, uuid)'),
 ('gridex_supply_rescission', 'FUNCTION', 'source_basis_v1(gridex_supply_rescission.artifacts, uuid)'),
 ('gridex_ai_processing', 'FUNCTION', 'header_tenant_basis_v1(uuid, text, text)'),
 ('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'),
 ('gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_contract_brp_v1(uuid, uuid, text, uuid, uuid, uuid, timestamp with time zone)'),
 ('gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'),
 ('gridex_brp_sources', 'FUNCTION', 'new_supply_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone)'),
 ('gridex_contract_source_intake', 'FUNCTION', 'registered_v1(gridex_contract_source_intake.artifacts)'),
 ('gridex_contract_source_intake', 'FUNCTION', 'receipt_v1(gridex_contract_source_intake.artifacts)'),
 ('gridex_contract_source_intake', 'FUNCTION', 'scope_v1(uuid, uuid, text, text)'),
 ('gridex_metering_method_changes', 'FUNCTION', 'contract_request_basis_v1(uuid, uuid, uuid, text, text)'),
 ('gridex_received_sources', 'FUNCTION', 'switch_brp_source_basis_v1(uuid, uuid, uuid, text)'),
 ('gridex_supply_rescission', 'FUNCTION', 'other_original_v1(gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'FUNCTION', 'send_day_block_v1(gridex_supply_rescission.artifacts, timestamp with time zone)'),
 ('gridex_supply_rescission', 'FUNCTION', 'mandate_current_v1(uuid, uuid, boolean)'),
 ]
basis_writer_only=[('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_contract_brp_v1(uuid, uuid, text, uuid, uuid, uuid, timestamp with time zone)'),
 ('gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'),
 ('gridex_brp_sources', 'FUNCTION', 'new_supply_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone)'),
 ('gridex_metering_method_changes', 'FUNCTION', 'contract_request_basis_v1(uuid, uuid, uuid, text, text)'),
 ('gridex_received_sources', 'FUNCTION', 'switch_brp_source_basis_v1(uuid, uuid, uuid, text)'),
 ]
basis_acl=[('gridex_brp_changes', 'ACL', 'FUNCTION registered_ground_v1(c uuid, env text, grid text, dir text, at timestamp with time zone)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registered_point_direction_v1(p_point public.metering_points, p_contract public.customer_contracts)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION original_may_be_sent_v1(o gridex_supply_rescission.outbound_operations, replaced boolean)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registered_brp_v1(c uuid, env text, dso text, grid text, dir text, at timestamp with time zone)'),
 ('public', 'ACL', 'FUNCTION gridex_rescission_bars_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id uuid, p_day date, p_disconnection_requested boolean, p_disconnected_on date)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION termination_blocks_v1(a gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION registered_source_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION source_basis_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'),
 ('gridex_ai_processing', 'ACL', 'FUNCTION header_tenant_basis_v1(c uuid, env text, supplier_id text)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION supply_network_v1(c uuid, env text, network text, grid text)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registered_contract_brp_v1(c uuid, ct uuid, env text, customer uuid, site uuid, point uuid, p_at timestamp with time zone)'),
 ('gridex_brp_sources', 'ACL', 'FUNCTION new_supply_source_v1(c uuid, ct uuid, actor uuid, phase text, env text, customer uuid, site uuid, point uuid, p_at timestamp with time zone)'),
 ('gridex_contract_source_intake', 'ACL', 'FUNCTION registered_v1(a gridex_contract_source_intake.artifacts)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION other_original_v1(a gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION send_day_block_v1(a gridex_supply_rescission.artifacts, observed timestamp with time zone)'),
 ]
basis_selected=[('-', 'ACL', 'SCHEMA gridex_brp_sources'),
 ('-', 'SCHEMA', 'gridex_brp_changes'),
 ('-', 'SCHEMA', 'gridex_brp_sources'),
 ('gridex_ai_processing', 'ACL', 'FUNCTION header_tenant_basis_v1(c uuid, env text, supplier_id text)'),
 ('gridex_ai_processing', 'FUNCTION', 'header_tenant_basis_v1(uuid, text, text)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registered_brp_v1(c uuid, env text, dso text, grid text, dir text, at timestamp with time zone)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registered_ground_v1(c uuid, env text, grid text, dir text, at timestamp with time zone)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registered_point_direction_v1(p_point public.metering_points, p_contract public.customer_contracts)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION registry_snapshot_v1(dso uuid, brp uuid)'),
 ('gridex_brp_changes', 'ACL', 'FUNCTION supply_network_v1(c uuid, env text, network text, grid text)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'),
 ('gridex_brp_changes', 'FUNCTION', 'registered_point_direction_v1(public.metering_points, public.customer_contracts)'),
 ('gridex_brp_changes', 'FUNCTION', 'registry_snapshot_v1(uuid, uuid)'),
 ('gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'),
 ('gridex_brp_sources', 'ACL', 'FUNCTION registry_basis_v1(c uuid, env text, network text, grid text, brp text, at timestamp with time zone, ground uuid)'),
 ('gridex_brp_sources', 'FUNCTION', 'registry_basis_v1(uuid, text, text, text, text, timestamp with time zone, uuid)'),
 ('gridex_contract_source_intake', 'ACL', 'FUNCTION registered_v1(a gridex_contract_source_intake.artifacts)'),
 ('gridex_contract_source_intake', 'FUNCTION', 'registered_v1(gridex_contract_source_intake.artifacts)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION original_may_be_sent_v1(o gridex_supply_rescission.outbound_operations, replaced boolean)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION other_original_v1(a gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION registered_source_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION send_day_block_v1(a gridex_supply_rescission.artifacts, observed timestamp with time zone)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION source_basis_v1(a gridex_supply_rescission.artifacts, reviewer uuid)'),
 ('gridex_supply_rescission', 'ACL', 'FUNCTION termination_blocks_v1(a gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'FUNCTION', 'original_may_be_sent_v1(gridex_supply_rescission.outbound_operations, boolean)'),
 ('gridex_supply_rescission', 'FUNCTION', 'other_original_v1(gridex_supply_rescission.artifacts)'),
 ('gridex_supply_rescission', 'FUNCTION', 'registered_source_v1(gridex_supply_rescission.artifacts, uuid)'),
 ('gridex_supply_rescission', 'FUNCTION', 'send_day_block_v1(gridex_supply_rescission.artifacts, timestamp with time zone)'),
 ('gridex_supply_rescission', 'FUNCTION', 'source_basis_v1(gridex_supply_rescission.artifacts, uuid)'),
 ('gridex_supply_rescission', 'FUNCTION', 'termination_blocks_v1(gridex_supply_rescission.artifacts)'),
 ('public', 'ACL', 'FUNCTION gridex_rescission_bars_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id uuid, p_day date, p_disconnection_requested boolean, p_disconnected_on date)'),
 ('public', 'FUNCTION', 'gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date)'),
 ('-', 'ACL', 'SCHEMA gridex_brp_changes'),
 ]
basis_released=[('gridex_ai_processing', 'ACL', 'FUNCTION header_company_basis_v1(c uuid, env text, supplier_id text, network_id text)'),
 ('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'),
 ]
with_recipient=new['sha'](new['schema_source']) in ('2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
recipient_new=[('gridex_unattributed_intake', 'FUNCTION', 'same_org_number_v1(text, text)'),
 ('gridex_unattributed_intake', 'FUNCTION', 'own_party_v1(text)'),
 ('gridex_unattributed_intake', 'FUNCTION', 'encoded_wire_view_v1(public.inbound_email_messages, text)'),
 ('gridex_unattributed_intake', 'FUNCTION', 'is_wrong_recipient_erasure_v1(text, jsonb, jsonb)'),
 ]
recipient_acl=[('gridex_unattributed_intake', 'ACL', 'FUNCTION same_org_number_v1(p_left text, p_right text)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION own_party_v1(p_ediel_id text)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION encoded_wire_view_v1(m public.inbound_email_messages, p_wire text)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION is_wrong_recipient_erasure_v1(p_table text, p_old jsonb, p_new jsonb)'),
 ]
# Unchanged since BASE56, now called by same_org_number_v1.
recipient_selected=[('public', 'FUNCTION', 'gridex_normalize_org_number(text)'),
 ('public', 'ACL', 'FUNCTION gridex_normalize_org_number(p_value text)'),
 ]
recipient_changed=[('gridex_ediel_common_header', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'),
 ('gridex_ediel_common_header', 'FUNCTION', 'require_current_scope_v1(jsonb)'),
 ]
transition=('public', 'FUNCTION', 'ediel_is_qualified_retention_transition_v1(public.ediel_messages, public.ediel_messages)')
usage=('-', 'ACL', 'SCHEMA gridex_unattributed_intake')
with_corrected=new['sha'](new['schema_source']) in ('1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
closed=('gridex_service_permission', 'FUNCTION', 'history_closed_locally_v1(uuid, uuid)')
intact=('gridex_ediel_retention', 'FUNCTION', 'contract_copy_preparation_intact_v1(uuid, uuid)')
intact_acl=('gridex_ediel_retention', 'ACL', 'FUNCTION contract_copy_preparation_intact_v1(c uuid, target uuid)')
corrected_new=[('gridex_customer_masterdata', 'FUNCTION', 'declaration_at_v1(uuid, uuid, text, timestamp with time zone)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'replaced_from_v1(uuid)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'stopped_from_v1(uuid)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'sent_basis_v1(gridex_customer_masterdata.preparations, public.ediel_messages)'),
 ]
corrected_acl=[('gridex_service_permission', 'ACL', 'FUNCTION history_closed_locally_v1(p_company_id uuid, p_permission_id uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION declaration_at_v1(c uuid, customer uuid, env text, at timestamp with time zone)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION replaced_from_v1(p_declaration uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION stopped_from_v1(p_declaration uuid)'),
 ('gridex_customer_masterdata', 'ACL', 'FUNCTION sent_basis_v1(p gridex_customer_masterdata.preparations, m public.ediel_messages)'),
 ]
corrected_changed=[('gridex_contract_source_intake', 'FUNCTION', 'claims_valid_v1(gridex_contract_source_intake.artifacts)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'reject_overlapping_declaration_v1()'),
 ('gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'require_current_v1(uuid, uuid, uuid, text)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'bind_original_v1()'),
 ('gridex_customer_masterdata', 'FUNCTION', 'prelock_message_v1(uuid, uuid)'),
 ('gridex_switch_cancellations', 'FUNCTION', 'prelock_customer_source_v1(uuid, uuid, uuid)'),
 ('gridex_switch_cancellations', 'FUNCTION', 'customer_source_v1(uuid, uuid, uuid, text)'),
 ('gridex_received_sources', 'FUNCTION', 'committed_permission_effects_v1(uuid, uuid, integer[])'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'prodat_permission_scope_projection_v2(uuid, text, uuid, text)'),
 ]
# Changed again after the capture that first brought them into the scope.
corrected_again=[('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'),
 ('gridex_service_permission', 'FUNCTION', 'z13_sites_covered_v1(public.ediel_service_assignments, public.metering_permissions)'),
 ('gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'),
 ]
# The bodies of the preceding capture, against which the earlier pins below still hold.
with_collection11=new['sha'](new['schema_source'])=='ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a'
# Every body which ec059ee5 brings into the scope or changes: its definition, how it relates to the preceding capture, and the migrations.
# literal: the text of the migration. edited: that migration rewrites the earlier body in place. kept: unchanged, new in the scope only.
collection11_pins={
  ('public', 'FUNCTION', 'gridex_z13_prior_purposes_v1(uuid, uuid, text, text, uuid[])'):('ab93fdd79096cb0ff4fe29e356ce46e2bdba9d94d5efe34b8a4dd43ec26294ce','literal',['20270120430005']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'test_system_reply_route_v1(public.ediel_route_profiles, text)'):('e2870b3a4511b3a040267f84cc24c5c45d20c68e0f4951a8da0a8ea7e49903c5','literal',['20270103140000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'guide_applies_v1(text, text, date)'):('9fd70137fa4107d10e9ef694d310101e1e099a81527131d633b6801b14626b5a','literal',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('4c6cb18ea9ae65207a05d15f151330c0b502b4e6cc478bd9dfab2dd0e9b28f2d','edited',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_source_v1(gridex_bilateral_prodat.start_h_decisions)'):('4cc3bd7ffb40a7cad24139abbb7778658b48ba90e65f298f85feec8828987519','literal',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_approved_v1(gridex_bilateral_prodat.artifacts, gridex_bilateral_prodat.reviews, boolean)'):('9e292beea5152600eae1d0e0dadf4f27ae91cb8c0994b88a8b75f96ff0f3dfd7','literal',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'ground_current_v1(uuid, uuid, timestamp with time zone)'):('05bf8cc0151d5cce02d8acb9a148f4bf0ec843800aeeea7c6625ee89a08d955a','edited',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_recorded_v1(uuid, uuid)'):('a3bd4bf4cb08ee1e255397061c1f05f5353241299828e92814cba07e7b28e6be','literal',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'sent_start_h_v1(public.ediel_messages, jsonb, jsonb)'):('4d43de3296485d0ff12eb5284b961e46b3b394da091d8ff54f9bf74bbdc6c785','literal',['20270103400000']),
  ('gridex_regulated_supply', 'FUNCTION', 'received_object_hash_v1(uuid, text, jsonb)'):('7d43089d835c202aa4ff98f43687a8e7969f8f85c25b4ee35d8f4cb68626a861','literal',['20261229500000']),
  ('gridex_regulated_supply', 'FUNCTION', 'received_ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'):('ef41541c72a5a7a77e31031e3087f806daf7f1d86ff6b791151c118cefb48076','literal',['20261229500000']),
  ('gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('0268deacb21938ce4fce2a8144ec44b4a77fb0e7ef9f42a9f1aa0fbe19fa7404','edited',['20261229000000']),
  ('gridex_regulated_supply', 'FUNCTION', 'ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'):('00980402c6cf25590f1d9b5f00acd55627a0be00f3106e2eb260d523afc8802f','edited',['20261229500000']),
  ('gridex_regulated_supply', 'FUNCTION', 'ground_wire_current_v1(uuid, uuid, uuid, timestamp with time zone, jsonb)'):('c260b817d432df1d203a63fd5cce52b5467a63a991401d98d7a13ad81b0c2806','edited',['20261229500000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'own_source_capability_v1(public.ediel_messages, jsonb, jsonb)'):('3a0a2c0054c228d2be394abb2b4ad79d2314ea801629dc8dd5f2ebd9a2ed9fe4','edited',['20261229500000', '20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'own_z05lk_v1(public.ediel_messages, jsonb, boolean)'):('b2f30a91fa0b0f3f8d8499af9ed33681f0bcd77e5093b1d713b450528f36e56b','literal',['20270120250000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'recorded_profile_authority_v1(uuid, uuid)'):('acceacc089eb0cb56eabee3fbc7c81b6dc569a84c2e2b20cb5135dcebe27c1c4','edited',['20270103400000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'recorded_closure_end_current_v1(uuid, uuid)'):('45f37f895f85dc20982848faacb89509ed67b3000651bb7f5cdab4c5230298a5','edited',['20270120250000']),
  ('gridex_business_expectations', 'FUNCTION', 'close_rejected_z01_request_v1(uuid, text, uuid, uuid, jsonb)'):('952d99360bedfb404235d165619f09b0aa572e7f1de55b788ec7cb5dc5d5339d','literal',['20270110168000']),
  ('gridex_business_expectations', 'FUNCTION', 'z01_object_refusal_v1(uuid, text, uuid, text, integer)'):('db30cbd89ce8d82b9e7e67ce9eee6afbfbd33b74009719bded09c0ea70f8323b','literal',['20270110168000']),
  ('gridex_business_expectations', 'FUNCTION', 'reconcile_before_supply_rescission_v1(uuid)'):('1c48611b1e29c263f827a5d4b3428e9329e01010a7e6c6a3b04e267edd796b3e','literal',['20270110168000']),
  ('gridex_ediel_readiness', 'FUNCTION', 'evidence_summary_v1(jsonb)'):('edcc1f84e9bb079af3bea3264b33acfe7312505ab0d983fd2f66a5ae34e64bfe','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'new_business_role_v1(text)'):('f786c63f2b2f0a749c0fc5dc86a587825081f2b7adbe4c800d34d7c9b226cf50','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'current_portal_identity_v1(uuid, text, text, timestamp with time zone)'):('289f4efa024fda6448df8d0c918b43239e94c3c2c288dd9e08095f56d2374292','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'is_portal_lapse_source_v1(text)'):('3e387370a35d0508a324a44a5f05c360f893a0163cdec90d09dffcb29ab11f4b','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'portal_evidence_identity_v1(public.ediel_agt_readiness)'):('12fe97825552250b0709d807c1e81e41919f36a76c22ec88b9033ca75c0a384c','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'portal_identity_changes_v1(jsonb, jsonb, jsonb)'):('02ae85990c03c3794b7b25f072728f1cd25477ec03db91d2b59b00ba2edfe1cf','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'scheduled_identity_changes_v1(public.ediel_agt_readiness)'):('0436d2590f81463be9e86ada301bbf491519de0f16c7f02900fa9a73662ff8cb','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'portal_lapses_v1(uuid, text, text)'):('7f2019f1c328d1cb22062a7ecdf10d218bf81341877c39fa4d8a324bb29216eb','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'last_portal_lapse_v1(uuid, text, text)'):('43e39ff59ef314a923f80652fe6fecfda8e134635443e84a7c4a7f525edc649b','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'mail_address_v1(text)'):('8ec903fb32b59d3e142b678e24797d9a775df8dbad55c77ed6bb381195ee3421','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'new_business_gate_enabled_v1()'):('a3199baba484858fc6528cc93794ed3baead9386e1a701c75d41a861084808b8','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'portal_identity_gaps_v1(jsonb, jsonb)'):('c308f8bccd203d08e8d3face99c71aea2046b71ad197b0a1a2535fc73e17d7e2','kept',[]),
  ('gridex_ediel_rules', 'FUNCTION', 'current_edition()'):('695c2651017f1df69d1b0c0c13ebbc8532325b90883f017867c60f401fc078bd','kept',[]),
  ('gridex_ediel_rules', 'FUNCTION', 'param(text, text, timestamp with time zone)'):('9149bd78f76d2ed940b1aa06aac21fb77799481b1981e4ac967468a32873ba01','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'portal_retest_until_v1(timestamp with time zone)'):('06b95e0c129c3bbd6a47144addffa785881f2d408dd5c1d3f4444b8dc8a9705d','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'new_business_status_v1(uuid, text, text, jsonb)'):('765e7dea3a01a4a759c729e9817f59ceb9670a529df1b8d1bd610b34fe2a0a70','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'approved_actor_tests_v1(uuid)'):('2ee4d7e497751c8216a7679a1fd55e4fc271bdb2c3ae4b30ce4a421f648ac977','kept',[]),
  ('gridex_unattributed_intake', 'FUNCTION', 'is_registered_v1(public.ediel_messages)'):('629264728cdcd3ad738514b1c115c16bc9f2b3031616b655488c58a198ebe7a2','kept',[]),
  ('gridex_unattributed_intake', 'FUNCTION', 'unregistered_tenantless_messages_v1()'):('d6184cb1de78311bee519fdb9d201996158a5359612b0e10232a4971a0e8279e','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'measure_tenant_integrity_v1()'):('087ac70739b23d0fe354db70184d236eb4655ae8873d9e36cc6ff6cede4db01f','kept',[]),
  ('gridex_ediel_readiness', 'FUNCTION', 'production_evidence_v1(uuid, boolean)'):('a0cff973240aad00dbd74cb1d1a8262fb07bab4ee329ea57771b9e55cd8f96fb','kept',[]),
  ('public', 'FUNCTION', 'canonical_ediel_production_evidence_readiness(uuid)'):('429d6ba43bcceed03c06ccf1ee8d09b0b6d441cd1302ca588b3aa051ab35870a','kept',[]),
  ('public', 'FUNCTION', 'canonical_tenant_operation_decision(uuid, text)'):('5585aa9e79d4de63aa0bc889f62b0d6b21a05da397ceee3c4be9bb62f7e2c5cb','edited',['20270103100000']),
  ('gridex_ediel_responses', 'FUNCTION', 'company_may_respond_v1(uuid, uuid)'):('0106b875725740665c84d45507e0c11beb07bb58cd073668bdbe0e3c03f7e1fd','literal',['20270103100000']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'require_response_service_actor_v1(uuid, uuid, uuid)'):('7c3ad56f3f378da9d225da2b7124111e353cfd4dc110a2fa21e245fd27a8fc1a','literal',['20270103100000']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'capture_positive_service_scope_v1(uuid, text, uuid, text, uuid)'):('382690aec93e7fc0ab309b6e476232e95ae8e8446ed297fbe7318c93b44f9c0c','edited',['20270103100000']),
  ('gridex_ediel_services', 'FUNCTION', 'local_stop_v1(public.ediel_service_assignments, public.ediel_data_access_grants)'):('adf603c39dd30fb496afbf03a1557be51e036de327a0feb04e29bd1ae74c8328','literal',['20270120190000']),
  ('gridex_service_permission', 'FUNCTION', 'move_hold_v1(public.ediel_service_assignments)'):('5985145c7649c8ee48564db1028b7b2e426eeb8f8c63aa9711b27937fc7c3c3b','literal',['20270110170000']),
  ('public', 'FUNCTION', 'ediel_service_assignment_assessment_v1(uuid, uuid)'):('6478a4d88f5446c2fe2243d1bdfdf5d3efcbd38849010d21b5f452770abc5ad1','edited',['20270110170000', '20270120190000', '20270120190001']),
  ('gridex_ediel_services', 'FUNCTION', 'late_value_scope_v1(uuid, uuid, uuid, timestamp with time zone, timestamp with time zone, uuid)'):('04528248506f364f236d0e6ebc6a652526859df6f1c27be3d3ae39abf10294b8','literal',['20270120190000']),
  ('public', 'FUNCTION', 'ediel_permission_source_is_current_v1(uuid, uuid, uuid)'):('3494327163c21465a8caeb4ac35924bbf2659d0b891d7de47937720a9c232d20','literal',['20261001044351']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'current_service_grant_set_v2(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'):('1b1ab16584a122efd8ce7a714de857789bfb63de1a2b880b88812521379f7c7d','edited',['20270120190001']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'require_positive_service_scope_v1(uuid, text, uuid, text)'):('106761c59a7662d2d9e9a55ae09d9f6debb384b754739669e2546fd15b00758d','edited',['20270103100000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'application_actor_role_v1(jsonb)'):('e68f5c7a609acdd6456b01919c9fd984c4111941c08ec0bacaf7d32af899bdcd','literal',['20270103220000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'application_process_v1(text, text)'):('899b011dabb984b0d29f261769d482db9238e4d9dc395fb57923f2ea2ae98dba','literal',['20270103220000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'):('df58a6e5bc69f452e2dc91710d82f3e591d6417748f1fa879c1b25b51e79738c','edited',['20270102213000', '20270103100000', '20270103110000', '20270103120000', '20270103150000']),
  ('gridex_received_sources', 'FUNCTION', 'prodat_edition_received_v1(jsonb, jsonb, text)'):('3b3cab5459cd3d425eff9be88f26a97bef0da421a0b1fa5c75b4051f3bb0a0a5','literal',['20270103200000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_v1(text)'):('5d84cdb0836a0197c6abdd3c1c301154bcf6e31f6722540950446154a1a63a3f','edited',['20270103200000', '20270103220000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_application_v1(public.ediel_messages, jsonb)'):('fa2f758520e01bf76e1ad2bfc55174f7705e0212f4b8ad7f4c02e77a8896e3f6','edited',['20270103220000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'source_wire_v1(public.ediel_messages)'):('74cebdd44577dd0e8fc275518235596b4663a3d1905eb9fa42e6e96423b09214','edited',['20270103220000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'source_matches_v1(jsonb, jsonb, public.ediel_messages)'):('b7a1fa2a1805eb03c9873c80e3f14e7934c742a772dd5d2d0010519e639fe315','edited',['20270103100000', '20270103220000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'file_mail_v1(uuid)'):('702ca6f68f29039e6924b7b7b40599a128b8613f1aa05069b303f0b2c7a44f52','literal',['20270103110000']),
  ('gridex_ediel_responses', 'FUNCTION', 'agent_at_receipt_v1(jsonb)'):('cee981ca7236cb8d88100339712a6675eeebd781198661d4ce3f76f50999ff33','edited',['20270103100000', '20270103120000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'require_current_endpoint_v1(jsonb)'):('e8c76a43d06b2ec537cecf07d435ef5ccc688f0facb13f353bdcb4e559018de9','edited',['20270103100000', '20270103110000']),
  ('gridex_unattributed_intake', 'FUNCTION', 'is_repeated_v1(uuid)'):('51aff5f928e1090b6801d1ae711f54efb8c85727f3f5c42f99c0849047d13414','literal',['20270103150000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'retained_source_v1(public.ediel_messages, boolean)'):('c510ed968c6b2ce4a9d9892a7314eabffc740ef5b178849315cded60ba0a97bc','edited',['20270103100000', '20270103110000', '20270103150000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'require_contrl_v1(public.ediel_messages)'):('658eb27943af1f2afc66d764ebc37e626f1502e50a8c64b6ec2491c35024c710','edited',['20270103110000', '20270103150000']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'read_exact_v2(uuid, text, uuid, uuid, text, uuid)'):('ef368a3fe86c2178636a1aef9c6c54ceb4f25d2edca15e8e238448ab73fcf661','edited',['20270103100000']),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_response_read_actor_v1(uuid, uuid, text, uuid)'):('c455c08e62e6ad00ed8cbc37351a8d3d971c2cc47d1c4eb7b58b3c12e81a216b','literal',['20270103100000']),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'read_business_original_v1(uuid, text, uuid, uuid, text, uuid, text)'):('23d084ccd599c6e0d20a9e300dc90dad477f1bdeeaacff66f989b96c5e1d7616','edited',['20270103100000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'family_basis_v1(uuid, text, text, timestamp with time zone, timestamp with time zone, jsonb)'):('4d035ee601587478b4ab9a50b2a4069e430ad32578d9735cad27c707f334d08a','edited',['20270103220000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'require_fresh_reply_process_v1(public.ediel_messages, jsonb)'):('02faa84eb84f34562c191f9511120b14b1641ea1cc02f531dd7e25c51da210fc','edited',['20270103220000']),
  ('gridex_ediel_source_rules', 'FUNCTION', 'prodat_send_edition_v1(date)'):('6dafab510824074491aa00eda65b8b1c9f33c60897207b767d67e71dcb944526','literal',['20270103210000']),
  ('gridex_ediel_source_rules', 'FUNCTION', 'prodat_send_wire_v1(date, jsonb)'):('a72a287a7724af49ef2b6debec4081a27422162f336078565cd5ed40bd0cfdcd','literal',['20270103210000']),
  ('gridex_supply_rescission', 'FUNCTION', 'outbound_source_capability_v1(uuid, uuid, text, text, uuid)'):('68304c01e18bf77ebc14ebbacf1fe72cd66364414b44387dc45aae24675c5e7c','edited',['20270103210000']),
  ('gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('322019f47157d4532cff2933abf6d7d1adbf0ec7cb8a040aa9327ca792f86e5c','edited',['20270103210000']),
  ('gridex_unattributed_intake', 'FUNCTION', 'claim_key_v1(uuid, text)'):('67243046f8834b6fe55cba94b9908c7b19b3440ccdcf7e7c62bcf91c1eb7d8b4','literal',['20270103150000']),
  ('gridex_utilts_binding', 'FUNCTION', 'area_product_v1(text, text)'):('25e119c11e2a402a3648d2d5e27f911df8cd373ae2a2cc7669eaba3f269f8e15','literal',['20270120222000']),
  ('gridex_utilts_binding', 'FUNCTION', 'settlement_area_identity_v1(jsonb, text)'):('81a11b8bafb983d94af31a65f7221fa92dc5657966154d8dd7d5bac66c4bef91','literal',['20270120222000']),
  ('gridex_utilts_binding', 'FUNCTION', 'settlement_area_item_matches_v1(jsonb, jsonb)'):('8a46f383f68b7abcb66f1bc1481e3e2696f134e7b9e05d144fa8645cd5275858','literal',['20270120222000']),
  ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_v1(uuid, uuid, text)'):('e968af03f1abf7ab7162d8f7d4111dfbcd2d49137485262e7e128406ce0acf29','edited',['20270120222000']),
  ('gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'):('2978555c56091e64ae5d8735e1d11b27bbd4ca816648bde96c8e1b039942e480','edited',['20261230000000', '20270110160000', '20270110161000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'):('85e52563cfb0343b79e2e4a6a719077594dacbe2a2dc3f4d8622c23170725e6b','edited',['20270103300000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'):('6020f621db83a6e54ae78f7e1185673263fe14c7b55713c21f16b5b2d8fe0bca','edited',['20270103300000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'):('c9417dca8c8afe2a41fb59962241c49d24095d0bf065673b23dfeafc95f1bb76','edited',['20270102213000', '20270103140000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'):('e3adbc668f3841f574dadf15868e14284a500d3a12f669e03a67ca6b499d8add','edited',['20270102213000', '20270103150000']),
  ('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'):('b2f442fb2bbce64d7533035bced84c488d01acceec4cb0eb2fa21053af396703','edited',['20261231000000', '20270120430005']),
  ('gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'):('81fb67ba1ffb40e458fa3ce9f1be2221878388240ceb326bd2ff73d6f4828acb','edited',['20270103110000', '20270103150000']),
  ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'):('a408f238599d7e4e7957c74a30387a15c5138133123a6b9a80eeca78a45dbeb1','edited',['20270120250001']),
  ('public', 'FUNCTION', 'ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid, uuid, text)'):('4aab25700dfab4629350a4ccb47f15c0b9237fa34dc6cbf1738919ed691d1b79','edited',['20270120250001']),
}
collection11_first=[('public', 'FUNCTION', 'gridex_z13_prior_purposes_v1(uuid, uuid, text, text, uuid[])'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'test_system_reply_route_v1(public.ediel_route_profiles, text)'),
 ]
collection11_listed_before=[('gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'),
 ('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'),
 ('gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'),
 ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'),
 ('public', 'FUNCTION', 'ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid, uuid, text)'),
 ]
collection11_same=[('gridex_ack_authority', 'FUNCTION', 'prodat_physical_scope_key_v1(uuid, integer, text)'),
 ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_objects_v1(text)'),
 ('public', 'FUNCTION', 'canonical_current_ediel_engine_schema_version()'),
 ('public', 'FUNCTION', 'gridex_claim_billing_automation_jobs(text, integer)'),
 ('public', 'FUNCTION', 'gridex_normalize_metering_point_id(text)'),
 ('public', 'FUNCTION', 'resolve_canonical_ediel_rule_pack(text, text, text, text, text, date)'),
 ]
collection11_writer_only=[('gridex_business_expectations', 'FUNCTION', 'close_rejected_z01_request_v1(uuid, text, uuid, uuid, jsonb)'),
 ('gridex_business_expectations', 'FUNCTION', 'reconcile_before_supply_rescission_v1(uuid)'),
 ('gridex_business_expectations', 'FUNCTION', 'z01_object_refusal_v1(uuid, text, uuid, text, integer)'),
 ]
collection11_acl=[('public', 'ACL', 'FUNCTION gridex_z13_prior_purposes_v1(p_company_id uuid, p_customer_id uuid, p_environment text, p_receiver_ediel_id text, p_message_ids uuid[])'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION test_system_reply_route_v1(p public.ediel_route_profiles, p_address text)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION guide_applies_v1(p_version text, p_revision text, p_day date)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_source_v1(p_decision gridex_bilateral_prodat.start_h_decisions)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_approved_v1(a gridex_bilateral_prodat.artifacts, r gridex_bilateral_prodat.reviews, p_open boolean)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_recorded_v1(p_profile uuid, p_company_id uuid)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION sent_start_h_v1(m public.ediel_messages, wire jsonb, own jsonb)'),
 ('gridex_regulated_supply', 'ACL', 'FUNCTION received_object_hash_v1(message uuid, source_hash text, own jsonb)'),
 ('gridex_regulated_supply', 'ACL', 'FUNCTION received_ground_current_v1(ground uuid, company uuid, point uuid, effective timestamp with time zone)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION own_z05lk_v1(m public.ediel_messages, own jsonb, recorded boolean)'),
 ('gridex_business_expectations', 'ACL', 'FUNCTION close_rejected_z01_request_v1(p_company uuid, p_environment text, p_source uuid, p_ack uuid, p_rejected jsonb)'),
 ('gridex_business_expectations', 'ACL', 'FUNCTION z01_object_refusal_v1(p_company uuid, p_environment text, p_source uuid, p_source_hash text, p_line_index integer)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION evidence_summary_v1(p_items jsonb)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION new_business_role_v1(p_role text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION current_portal_identity_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_at timestamp with time zone)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION is_portal_lapse_source_v1(p_source_type text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_evidence_identity_v1(r public.ediel_agt_readiness)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_identity_changes_v1(p_previous jsonb, p_present jsonb, p_evidence jsonb)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION scheduled_identity_changes_v1(r public.ediel_agt_readiness)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_lapses_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION last_portal_lapse_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION mail_address_v1(p_value text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION new_business_gate_enabled_v1()'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_identity_gaps_v1(p_evidence jsonb, p_current jsonb)'),
 ('gridex_ediel_rules', 'ACL', 'FUNCTION current_edition()'),
 ('gridex_ediel_rules', 'ACL', 'FUNCTION param(p_rule_id text, p_key text, p_at timestamp with time zone)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_retest_until_v1(p_from timestamp with time zone)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION new_business_status_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_message jsonb)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION approved_actor_tests_v1(p_company_id uuid)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION is_registered_v1(m public.ediel_messages)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION unregistered_tenantless_messages_v1()'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION measure_tenant_integrity_v1()'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION production_evidence_v1(p_company_id uuid, p_approving boolean)'),
 ('gridex_ediel_responses', 'ACL', 'FUNCTION company_may_respond_v1(p_company_id uuid, p_original_id uuid)'),
 ('gridex_ediel_ack_replay', 'ACL', 'FUNCTION require_response_service_actor_v1(c uuid, actor uuid, original_id uuid)'),
 ('gridex_ediel_services', 'ACL', 'FUNCTION local_stop_v1(a public.ediel_service_assignments, g public.ediel_data_access_grants)'),
 ('gridex_service_permission', 'ACL', 'FUNCTION move_hold_v1(a public.ediel_service_assignments)'),
 ('gridex_ediel_services', 'ACL', 'FUNCTION late_value_scope_v1(p_company_id uuid, p_permission_id uuid, p_site_id uuid, p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_grant_id uuid)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION application_actor_role_v1(p_process jsonb)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION application_process_v1(p_code text, p_reason text)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION prodat_edition_received_v1(p_message_type jsonb, p_known jsonb, p_interchange_date text)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION file_mail_v1(p_mail uuid)'),
 ('gridex_ediel_responses', 'ACL', 'FUNCTION agent_at_receipt_v1(p_evidence jsonb)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION is_repeated_v1(p_source uuid)'),
 ('gridex_ediel_duplicate_responses', 'ACL', 'FUNCTION require_response_read_actor_v1(c uuid, actor uuid, phase text, original_id uuid)'),
 ('gridex_ediel_source_rules', 'ACL', 'FUNCTION prodat_send_edition_v1(p_day date)'),
 ('gridex_ediel_source_rules', 'ACL', 'FUNCTION prodat_send_wire_v1(p_day date, p_tokens jsonb)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION claim_key_v1(p_source uuid, p_key text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION area_product_v1(p_series text, p_message text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION settlement_area_identity_v1(tokens jsonb, transaction_id text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION settlement_area_item_matches_v1(tokens jsonb, item jsonb)'),
 ]
# The new schemas. Two of them have no grants at all in ROOT, and the replay must not have any either.
collection11_selected=[('-', 'ACL', 'SCHEMA gridex_ediel_rules'),
 ('-', 'SCHEMA', 'gridex_ediel_readiness'),
 ('-', 'SCHEMA', 'gridex_ediel_responses'),
 ('-', 'SCHEMA', 'gridex_ediel_rules'),
 ('public', 'ACL', 'FUNCTION canonical_current_ediel_engine_schema_version()'),
 ('public', 'ACL', 'FUNCTION canonical_ediel_production_evidence_readiness(p_company_id uuid)'),
 ('public', 'ACL', 'FUNCTION canonical_tenant_operation_decision(p_company_id uuid, p_operation text)'),
 ('public', 'ACL', 'FUNCTION gridex_claim_billing_automation_jobs(p_worker_id text, p_limit integer)'),
 ('public', 'ACL', 'FUNCTION gridex_normalize_metering_point_id(p_value text)'),
 ('public', 'ACL', 'FUNCTION resolve_canonical_ediel_rule_pack(p_market text, p_family text, p_message_code text, p_transaction_subtype text, p_direction text, p_business_date date)'),
 ('-', 'ACL', 'SCHEMA gridex_ediel_readiness'),
 ('-', 'ACL', 'SCHEMA gridex_ediel_responses'),
 ]
collection11_released=[('gridex_ediel_ack_replay', 'ACL', 'FUNCTION require_current_service_actor_v1(c uuid, actor uuid)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'require_current_service_actor_v1(uuid, uuid)'),
 ('gridex_ediel_duplicate_responses', 'ACL', 'FUNCTION require_business_read_actor_v1(c uuid, actor uuid, phase text)'),
 ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_business_read_actor_v1(uuid, uuid, text)'),
 ]
collection11_changed=[('gridex_bilateral_prodat', 'FUNCTION', 'ground_current_v1(uuid, uuid, timestamp with time zone)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'own_source_capability_v1(public.ediel_messages, jsonb, jsonb)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'recorded_closure_end_current_v1(uuid, uuid)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'recorded_profile_authority_v1(uuid, uuid)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'),
 ('gridex_customer_masterdata', 'FUNCTION', 'basis_v1(uuid, uuid, uuid, timestamp with time zone, text, text, timestamp with time zone, jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'capture_positive_service_scope_v1(uuid, text, uuid, text, uuid)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'current_service_grant_set_v2(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'read_exact_v2(uuid, text, uuid, uuid, text, uuid)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'require_positive_service_scope_v1(uuid, text, uuid, text)'),
 ('gridex_ediel_duplicate_responses', 'FUNCTION', 'read_business_original_v1(uuid, text, uuid, uuid, text, uuid, text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_v1(text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'family_basis_v1(uuid, text, text, timestamp with time zone, timestamp with time zone, jsonb)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_application_v1(public.ediel_messages, jsonb)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'require_fresh_reply_process_v1(public.ediel_messages, jsonb)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'source_matches_v1(jsonb, jsonb, public.ediel_messages)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'source_wire_v1(public.ediel_messages)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'require_contrl_v1(public.ediel_messages)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'require_current_endpoint_v1(jsonb)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'retained_source_v1(public.ediel_messages, boolean)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'),
 ('gridex_regulated_supply', 'FUNCTION', 'ground_current_v1(uuid, uuid, uuid, timestamp with time zone)'),
 ('gridex_regulated_supply', 'FUNCTION', 'ground_wire_current_v1(uuid, uuid, uuid, timestamp with time zone, jsonb)'),
 ('gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'),
 ('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'),
 ('gridex_supply_rescission', 'FUNCTION', 'outbound_source_capability_v1(uuid, uuid, text, text, uuid)'),
 ('gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'),
 ('gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'),
 ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_v1(uuid, uuid, text)'),
 ('public', 'FUNCTION', 'ediel_permission_source_is_current_v1(uuid, uuid, uuid)'),
 ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'),
 ('public', 'FUNCTION', 'ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid, uuid, text)'),
 ('public', 'FUNCTION', 'ediel_service_assignment_assessment_v1(uuid, uuid)'),
 ]
collection11_rest=[key for key in collection11_pins if key not in collection11_first+collection11_listed_before]
collection11_readers=['gridex_bilateral_prodat.own_z05lk_v1', 'gridex_bilateral_prodat.start_h_approved_v1', 'gridex_bilateral_prodat.start_h_recorded_v1', 'gridex_bilateral_prodat.start_h_source_v1', 'gridex_ediel_header_negative_birth.application_actor_role_v1', 'gridex_ediel_header_negative_birth.application_process_v1', 'gridex_ediel_responses.agent_at_receipt_v1', 'gridex_ediel_rules.current_edition', 'gridex_ediel_rules.param', 'gridex_ediel_source_rules.prodat_send_edition_v1', 'gridex_ediel_technical_ack.test_system_reply_route_v1', 'gridex_received_sources.prodat_edition_received_v1', 'gridex_regulated_supply.received_ground_current_v1', 'gridex_regulated_supply.received_object_hash_v1', 'gridex_unattributed_intake.claim_key_v1', 'gridex_unattributed_intake.is_repeated_v1', 'public.gridex_normalize_metering_point_id']
# The definitions of the preceding capture, against which every earlier pin below still holds.
reviewed=dict(new['expected'])
body_text=lambda text:text.split(' AS $',1)[1].split('$',1)[1].rsplit('$',2)[0]
if with_collection11:
 recent=run(subprocess.check_output(['git','show','795466e8df77b219ad57380c45e5d1d1e9186f98:supabase/schema.sql'],text=True))
 assert new['sha'](recent['schema_source'])=='bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b'
 # The two physical scope functions are the same as in BASE56 and belong to the writer closure only.
 outside={*collection11_writer_only,*(key for key in collection11_same if key[2].startswith('prodat_physical_')),*(key for key in collection11_acl if key[0]=='gridex_business_expectations')}
 assert new['selected']==(recent['selected']|({*collection11_pins,*collection11_same,*collection11_acl,*collection11_selected}-outside))-set(collection11_released)
 assert recent['selected']-new['selected']==set(collection11_released)
 assert new['reader_names']==recent['reader_names']|set(collection11_readers) and len(collection11_readers)==17
 assert sorted(key for key in recent['selected']&new['selected'] if recent['expected'].get(key)!=new['expected'].get(key))==sorted(collection11_changed)
 for key in [*collection11_pins,*collection11_changed]:
  if key in recent['expected']:reviewed[key]=recent['expected'][key]
 origins={path.split('/')[-1][:14]:pathlib.Path(path).read_text() for path in ['supabase/migrations/20261001044351_ediel_partial_permission_source_effects.sql', 'supabase/migrations/20261229000000_ediel_production_direction_and_consumption_link.sql', 'supabase/migrations/20261229500000_ediel_production_receipt_obligation.sql', 'supabase/migrations/20261230000000_correct_customer_sources.sql', 'supabase/migrations/20261231000000_ediel_close_history_permission_locally.sql', 'supabase/migrations/20270102213000_ediel_reply_routes_from_registry.sql', 'supabase/migrations/20270103100000_ediel_responses_any_company_status.sql', 'supabase/migrations/20270103110000_ediel_shared_address_file_contrl.sql', 'supabase/migrations/20270103120000_ediel_answers_after_agent_end.sql', 'supabase/migrations/20270103140000_ediel_test_system_traffic.sql', 'supabase/migrations/20270103150000_ediel_file_contrl_every_family.sql', 'supabase/migrations/20270103200000_prodat_edition_received.sql', 'supabase/migrations/20270103210000_z08h_send_edition.sql', 'supabase/migrations/20270103220000_prodat_311_expected_application.sql', 'supabase/migrations/20270103300000_ediel_application_error_customer_id.sql', 'supabase/migrations/20270103400000_ediel_z03h_bilateral_agreement.sql', 'supabase/migrations/20270110160000_registered_address_parts.sql', 'supabase/migrations/20270110161000_intake_care_of.sql', 'supabase/migrations/20270110168000_z01_negative_aperak_ends_z02_wait.sql', 'supabase/migrations/20270110170000_permission_move.sql', 'supabase/migrations/20270120190000_late_value_scope.sql', 'supabase/migrations/20270120190001_late_grant_set.sql', 'supabase/migrations/20270120222000_ediel_settlement_area_series.sql', 'supabase/migrations/20270120250000_z05lk_independent_end.sql', 'supabase/migrations/20270120250001_z05lk_ack_scope.sql', 'supabase/migrations/20270120430005_z13_covering_purpose.sql']}
 for key,(digest,origin,migrations) in collection11_pins.items():
  text=new['expected'][key]
  assert new['sha'](text)==digest,key
  assert origin in ('literal','edited','kept') and (origin=='kept')==(recent['expected'].get(key)==text),key
  for migration in migrations:
   if origin=='literal':assert body_text(text) in origins[migration],key
   elif key[0]!='gridex_regulated_supply':assert (key[0]+'.'+key[2].split('(')[0]).replace('public.','') in origins[migration],key
 for key in collection11_same:assert recent['expected'][key]==new['expected'][key],key
 assert all(key not in new['expected'] for key in collection11_selected[-2:])
 # Nothing in the scope is opened to signed-in or anonymous callers, and no guard loses its fixed search path.
 for key in [*collection11_pins]:
  assert re.search(r"\bSET search_path TO ",new['expected'][key].split(' AS $',1)[0]) or key in [ ],key
 for key in collection11_acl:
  assert new['expected'][key].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in new['expected'][key] and not re.search(r' TO (?:anon|authenticated|PUBLIC)\b',new['expected'][key]),key
settled=dict(reviewed)
if with_corrected:
 captured=new['blocks'](subprocess.check_output(['git','show','bf081848c841b1a5590c99a1f14ebb4c49fd70d2:supabase/schema.sql'],text=True))
 for key in [*corrected_changed,*corrected_again]:
  assert captured[key]!=settled[key],key
  settled[key]=captured[key]
with_replies=new['sha'](new['schema_source']) in ('e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
replies_new=[('gridex_ediel_technical_ack', 'FUNCTION', 'reply_family_v1(text, text)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_route_current_v1(public.ediel_route_profiles, text)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'reply_reference_matches_v1(public.ediel_route_profiles, text, text, text)'),
 ]
replies_acl=[('gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_family_v1(p_message_family text, p_application text)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_route_current_v1(p public.ediel_route_profiles, p_address text)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION reply_reference_matches_v1(p public.ediel_route_profiles, p_address text, p_application text, p_source_family text)'),
 ]
replies_scope=('gridex_ediel_ack_replay', 'FUNCTION', 'create_scope_v2(uuid, text, uuid, text, uuid, text, text, text, text, jsonb, jsonb)')
additions=({readable,readable_acl} if with_readable else set())|(set(reception_new+reception_acl) if with_reception else set())|(set(basis_selected) if with_basis else set())|(set(recipient_new+recipient_acl+recipient_selected) if with_recipient else set())|({closed,intact,intact_acl,*corrected_new,*corrected_acl} if with_corrected else set())|({*replies_new,*replies_acl} if with_replies else set())|({key for key in [*collection11_pins,*collection11_same,*collection11_acl,*collection11_selected] if key in new['selected']} if with_collection11 else set())
released=(set(basis_released) if with_basis else set())|(set(collection11_released) if with_collection11 else set())
assert released<=old['selected']|additions and new['selected']==(old['selected']|additions)-released and len(new['selected'])==(1065 if with_collection11 else 953 if with_replies else 947 if with_corrected else 935 if with_recipient else 925 if with_basis else 893 if with_reception else 883 if with_readable else 881)
assert new['reader_names']==(old['reader_names']-({'gridex_ai_processing.header_company_basis_v1'} if with_basis else set()))|({readable_name} if with_readable else set())|({'gridex_received_sources.committed_supply_receptions_v1'} if with_reception else set())|({key[0]+'.'+key[2].split('(')[0] for key in basis_selected if key[1]=='FUNCTION'} if with_basis else set())|({key[0]+'.'+key[2].split('(')[0] for key in [*recipient_new,recipient_selected[0]] if key[2]!='is_wrong_recipient_erasure_v1(text, jsonb, jsonb)'} if with_recipient else set())|({'gridex_customer_masterdata.declaration_at_v1','gridex_customer_masterdata.sent_basis_v1','gridex_ediel_retention.contract_copy_preparation_intact_v1'} if with_corrected else set())|({key[0]+'.'+key[2].split('(')[0] for key in replies_new} if with_replies else set())|(set(collection11_readers) if with_collection11 else set()) and old['relation_keys']==new['relation_keys']
assert old['guard_catalog_sha256']=='e8a5b51d921975af45376ee23b2570f8c57777b267af204f240d06b9cb2ed153'
with_utc=new['sha'](new['schema_source']) in ('98e25eedb7b288f9bc6f39ffde566e2f92e9bb4dd5d223d0110d4386615437c7','5b9d8af4245cefe443c7c59529426ae73d202c0e8a49abf0f335f14dfbbe812e','7a50a3f93b5829e63be6111d905789d58ca49b1c6de7017e7a578dc87db2e72d','048dbcc96e6c13870298630ba34db8e1360c6fa6755e0475ae20eabd29c132f2','226892e62b20091b6d027d52f2184235217485b38b3d872804b2330701026131','b0f23940650a7bebc97944106e60c339f8ffbc74e843410f96fb40c3f577f404','3b8caacc6cb8392632c424c0d1a66c5d2f29e404e89dd8fa9740a4b0e5e88ba0','162c523ca597492fee615c5ea08a177cc1fbd21fadfa582de7611e8c0890f546','c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa','3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
with_selection=new['sha'](new['schema_source']) in ('3f59de29ef803d344613edebbdfabf8732f677c60ad2d538f7e324ca1a996099','f2446e817a3a874499fede8d83125d00c77e40ca71352a8ac413beb2b41f13af','db8324cd2e13193c70597924a73a9bee5f34d92f5ca43ce15d9d1d809fbc29e8','8d67c98b513bdeed51109cf5b834e4bc6b3d051f7d772deda05166bc885c1d59','98d93f56c8b48a3b9a85f74c2e6e33dbaeb592e8dde12a56d2fafa8c91d77afb','efefef384713cd554fe9aa16d77847f8a5d5d36dba5fdc04398eb9702d645278','1dffd96ad3c83355c028d96a278b4d29868f1048358a6ef7888ac5d1e7df296c','86d9716aa012f5a66036a93bb2bdf9c6e2bf07902e876b82c3c474fce4c9a608','2c968466a09631f1a11c594559c2a10c8081cda97b31029baae26dcd5f9dac02','1017ed7259f95b859d273553ecd1975c8d8fde1541244898632a0ed2086ee5a6','6bcb65121da0f6729ab87a6826363676c8bc16ab0d653027d639fc7ab421e187','48916f2e01f52c4dbfa4a027cbf91600186b979ee182cd939e3db332d363b529','cb9c950e1fc3893a863efd362ee1671218264baad7715035e82402cb630cf821','e21ac3ce506587d9ce8350f20b6ae2937554fc14d810a9bbe5f7348585dae760','bc97c88b4a2ccf9efc934547f65753b97732ca54242d8707cba5671ceea8ec9b','ec059ee59735f9a256e24f27def4a6ea1cfd552d05d8ba748559725e08ce185a','3ebb69f051b878fd3d45e3e7b20358fc9b4485bad04f5d01c52cee138816f4f1','256f9fae66b7decdfe99bd392770494630334a45a45123da28674e727ba5b4c5','46c086d94180b53b83ad46d920c503869b7e1de05738d584d5df853b27b4ca84','35ac86e8e7d2f5439def9f6bd8cdd5bd517c4f7fe0466fb11e2d53a033e12dc1')
with_recovery=with_selection or new['sha'](new['schema_source'])=='c34f39dfe3d5287866fa8e45f3d9e8a38eae46d383753c07681bbb2b36eef0aa'
assert new['guard_catalog_sha256']==('4d3b17cd3298b8e2a3db4e7a00dc642ed98a2725b6c712c3fef2398166abcf4e' if with_collection11 else 'e82bfa15d3ef731261af14a9d320641705f17d621afed0fa827a09abc52cd051' if with_replies else '4916ead243cd85c89225181b2dbb2a38a26e367c4a2b7a1b4769c36c0089586b' if with_corrected else '9674cc02c96216c7391efbf3ce23bb2bd599acbd3f0b8f925ad05353e2038790' if with_recipient else '686fae22bf909eb12cec1045927d184ba8b794957d839b419dc2daefcc198071' if with_basis else '2cd469d7b023f563abcf731dc4f38933fcb28951159059bd64c4e280b2d8ba47' if with_reception else 'f0d0d169dc70769309489be152d3dc1e71c5c356d2dfcedc504814a2aba978b3' if with_readable else '1ad4e5b1cfc991a46a4f961d8cddfaace1c2c466bed6d367d802bc44d8de7662' if with_selection else '122693569db59612d576da5694158fa8bf148dd6c6a5f342abd98ae521ef5bf5' if with_recovery else '11e53c32ffbe53680c7c89caa19728c021bb706e3617825e2779429c53ca96a8' if with_utc else 'db0f575273e501c839e4374c1c5377d5dafb1bb511c056bc78bedfaf8ae5bee7')
changed={k for k in old['selected'] if old['expected'].get(k)!=new['expected'].get(k)}
selector=('gridex_ediel_technical_ack','FUNCTION','select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)')
utc=('gridex_received_sources','FUNCTION','supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)')
recovery=('gridex_received_sources','FUNCTION','assess_recovery_source_v1(uuid, uuid, uuid, uuid, uuid, uuid, text)')
selection=('gridex_unattributed_intake','FUNCTION','selection_v1(public.inbound_ediel_parse_results)')
assert changed==({selector,utc,recovery,selection} if with_selection else {selector,utc,recovery} if with_recovery else {selector,utc} if with_utc else {selector})|(set(readers) if with_readable else set())|(set(reception_changed) if with_reception else set())|({key for key in basis_keys if key in old['selected']} if with_basis else set())|({*recipient_changed,transition,usage} if with_recipient else set())|({key for key in [*corrected_changed,*corrected_again] if key in old['selected']} if with_corrected else set())|({replies_scope} if with_replies else set())|({key for key in collection11_changed if key in old['selected']} if with_collection11 else set())|({key for key in collection11_released if key[1]=='FUNCTION'} if with_collection11 else set()),changed
assert not with_basis or len(set(basis_keys)&old['selected'])==5
if with_recipient:
 # The reviewed migrations change the existing bodies by exact text edits. Read the edits and replay them on the old bodies.
 answer=pathlib.Path('supabase/migrations/20261227200000_ediel_wrong_recipient_negative_aperak.sql').read_text()
 erasure=pathlib.Path('supabase/migrations/20261227300000_ediel_wrong_recipient_erasure.sql').read_text()
 assert new['sha'](answer)=='c2c56485cb187168dc6d40c3a5c3fdd0dc52196062337c10806b5b8a6d0f5c9c'
 assert new['sha'](erasure)=='e7152fd688c0f5c5149a1b018e771a72ff043f08cef5d8d26563cad1d0fa9778'
 recipient_edits={}
 for routine,before_text,after_text in re.findall(r"\('(gridex_[a-z_]+\.[a-z0-9_]+)\([^']*\)',\s*\$a\$(.*?)\$a\$,\s*(?:\$b\$(.*?)\$b\$|'')\)",answer,re.S):
  recipient_edits.setdefault(routine,[]).append((before_text,after_text))
 assert {k:len(v) for k,v in recipient_edits.items()}=={'gridex_unattributed_intake.selection_v1':2,'gridex_ediel_common_header.assert_ack_v1':3,'gridex_ediel_common_header.require_current_scope_v1':1}
 for key in recipient_changed:
  text=old['expected'][key]
  for before_text,after_text in recipient_edits[key[0]+'.'+key[2].split('(')[0]]:
   assert text.count(before_text)==1,before_text
   text=text.replace(before_text,after_text,1)
  assert reviewed[key]==text,key
 # The retention rule keeps every earlier condition and gains one alternative, which needs an immutable erasure receipt.
 line=" OR gridex_unattributed_intake.is_wrong_recipient_erasure_v1('ediel_messages',to_jsonb(oldrow),to_jsonb(newrow))\n"
 assert line.strip().replace("'","''") in erasure and old['expected'][transition].endswith('\n$$;') and reviewed[transition]==old['expected'][transition][:-3]+line+'$$;'
 recipient_definitions={
  ('gridex_unattributed_intake', 'FUNCTION', 'same_org_number_v1(text, text)'):'60e6b55602831eb747a415410934c4eddc7ed479bf5719498abdd09969cdd104',
  ('gridex_unattributed_intake', 'FUNCTION', 'own_party_v1(text)'):'7013d04f311c537c63fcba0c1fe98b697610a55f66e42c8819c4049fee916fcb',
  ('gridex_unattributed_intake', 'FUNCTION', 'encoded_wire_view_v1(public.inbound_email_messages, text)'):'eea2892258e712d0aeb4790553d31e8a96b4a194d7d2cb7a9de810fef43502dd',
  ('gridex_unattributed_intake', 'FUNCTION', 'is_wrong_recipient_erasure_v1(text, jsonb, jsonb)'):'091734890ff3324a6992038855e23f193fafe430151907e5f46bc0b2512e265b',
 }
 assert list(recipient_definitions)==recipient_new
 for key,digest in recipient_definitions.items():
  text=reviewed[key]
  assert new['sha'](text)==digest,key
  assert text.split(' AS $',1)[1].split('$',1)[1].rsplit('$',2)[0] in (erasure if 'is_wrong_recipient' in key[2] else answer),key
 for key in recipient_acl:
  owner_grant='\nGRANT ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' TO gridex_ediel_retention_owner;' if 'is_wrong_recipient' in key[2] else ''
  assert reviewed[key]=='REVOKE ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' FROM PUBLIC;'+owner_grant,key
 assert reviewed[usage]==old['expected'][usage]+'\nGRANT USAGE ON SCHEMA gridex_unattributed_intake TO gridex_ediel_retention_owner;'
 assert all(reviewed[key]==old['expected'][key] for key in recipient_selected)
if with_selection:
 # A single message keeps its rule. Several messages need the recorded decision for exactly these bytes.
 pairs=[("rowtype;env jsonb","rowtype;messages integer;env jsonb"),
  ("  OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH')<>1 THEN RETURN false;END IF;\n",
   "  THEN RETURN false;END IF;\n -- PROV.A14: a complete multi-message exchange is selected only after the recorded\n -- decision of an authorized person for exactly these bytes. One message is unchanged.\n"
   " SELECT count(*) INTO messages FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';\n IF messages<1 OR messages>1 AND NOT EXISTS(SELECT FROM public.ediel_packaging_contrl_releases d\n"
   "  WHERE d.inbound_email_message_id=m.id AND d.environment=m.environment\n   AND d.source_sha256=gridex_unattributed_intake.sha_v1(p.raw_payload)) THEN RETURN false;END IF;\n"),
  ("INTO family FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';","INTO family FROM jsonb_array_elements(tokens)WITH ORDINALITY t(x,ord) WHERE x->>'tag'='UNH' ORDER BY ord LIMIT 1;"),
  ("INTO code FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='BGM';","INTO code FROM jsonb_array_elements(tokens)WITH ORDINALITY t(x,ord) WHERE x->>'tag'='BGM' ORDER BY ord LIMIT 1;")]
 body=old['expected'][selection]
 if with_recipient:
  # Coded or decrypted mail is read from the mail's own bytes instead of being refused.
  pairs+=recipient_edits['gridex_unattributed_intake.selection_v1']
 for before_text,after_text in pairs:
  assert body.count(before_text)==1,before_text
  body=body.replace(before_text,after_text,1)
 assert reviewed[selection]==body
if with_recovery:
 guard="(m.contrl_status='received') IS TRUE OR (m.aperak_status='received') IS TRUE"
 answered="(m.contrl_status IN ('received','accepted','rejected','failed')) IS TRUE OR (m.aperak_status IN ('received','accepted','rejected','failed')) IS TRUE"
 assert old['expected'][recovery].count(guard)==1
 assert reviewed[recovery]==old['expected'][recovery].replace(guard,answered,1)
if with_utc:
 before=old['expected'][utc]
 anchor="    SET search_path TO 'pg_catalog'\n"
 assert before.count(anchor)==1
 assert reviewed[utc]==before.replace(anchor,anchor+"    SET \"TimeZone\" TO 'UTC'\n",1)
if with_readable:
 # Each reader keeps its text and wraps exactly one source argument in the new function.
 wraps=dict(zip(readers,['p_raw','source_raw','p_source_raw','p_source_raw','source_raw','m.raw_payload','raw']))
 for key in readers:
  before_text,after_text=old['expected'][key],reviewed[key]
  calls=[f+'('+wraps[key]+')' for f in ('gridex_utilts_binding.wire_tokens_v1','gridex_received_sources.closure_wire_tokens_v2')]
  hits=[c for c in calls if after_text==before_text.replace(c,c.replace('('+wraps[key]+')','('+readable_name+'('+wraps[key]+'))'),1) and before_text.count(c)==1]
  assert len(hits)==1,key
 assert reviewed[readable_acl]=='REVOKE ALL ON FUNCTION gridex_received_sources.z02_readable_wire_v1(p_raw text) FROM PUBLIC;'
if with_reception:
 # Each body is the one its reviewed migration installs: literally, by its own content pins, or line by line.
 supply=pathlib.Path('supabase/migrations/20261227000000_ediel_supply_reception.sql').read_text()
 permission=pathlib.Path('supabase/migrations/20261227800000_ediel_z18v_send_date_z13_subtype.sql').read_text()
 assert new['sha'](supply)=='ec7d9cdea9429d6a3d12a927dbea214343884ddb4930ef91cbbe39efff50e1c3'
 assert new['sha'](permission)=='69c7b46ac4e9ea44269c5379aaa394e2837ef3e1b05148483fe3c3f928afbed4'
 body=lambda text:text.split(' AS $',1)[1].split('$',1)[1].rsplit('$',2)[0]
 definitions={
  ('gridex_service_permission', 'FUNCTION', 'message_may_have_left_v1(uuid, uuid)'):'15c24b9e431694cdb71ea8ce1553300f5993a2ccf8af1e2e90e4ad873f26635a',
  ('gridex_service_permission', 'FUNCTION', 'termination_refused_v1(gridex_service_permission.origins)'):'8dbef9eafc9183bea77ebba4adb70dbae5d8c969848e60ae45024ad841cb5273',
  ('gridex_service_permission', 'FUNCTION', 'z13_covering_v1(public.ediel_service_assignments, public.metering_permissions)'):'c4b4081643d9d4526024ab98ce8e80c525a2bdd4c8707dc37baa1db95dc7986d',
  ('gridex_service_permission', 'FUNCTION', 'z13_sites_covered_v1(public.ediel_service_assignments, public.metering_permissions)'):'d06b23ff54ee303353ff243df2cc0f412d5b41d0e01277801eb5197f4dd79bd3',
  ('gridex_received_sources', 'FUNCTION', 'committed_supply_receptions_v1(uuid, uuid)'):'3f0728e32e7af863cb458306d14c22806082e53ab6f0256666b5d2aa74663b47',
  ('gridex_ediel_ack_guide', 'FUNCTION', 'require_before_prodat_scope_v1(public.ediel_messages)'):'7cffe1eda6a3b42d186e457766ce9a489e67d347e631bde81b0c45d418b04941',
  ('gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'):'455117009bd22936fd412422d9d047d9e92dc8341319985b6263a164acad266f',
  ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'):'0848b91461e36a6505681ee8244ed27cf653a392b60f2a9a54c9e4d26c8aecdf',
  ('public', 'FUNCTION', 'ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid, uuid, text)'):'93672563f3ec7da6f91b9e5b713ccbf64ff4ba1dde520c640b811cf410acbb79',
  ('gridex_service_permission', 'FUNCTION', 'context_source_base_v1(uuid, uuid, uuid, bigint, text, uuid)'):'598df409a156e698cebb69693af2babc4ddcaade8544873f282cc8aba3c82919',
  ('gridex_service_permission', 'FUNCTION', 'require_original_source_current_v1(uuid, uuid)'):'faaa50735a588fbb94dfdd15b6ecce9c7218f30644daf6b10f25affe2c89d487',
 }
 assert set(definitions)==set(reception_new+reception_changed)
 for key,digest in definitions.items():
  text=settled[key];source=permission if key[0]=='gridex_service_permission' else supply
  assert new['sha'](text)==digest,key
  if key in reception_new:assert body(text) in source,key
  elif 'context_source_base_v1' in key[2]:assert "qualified_sha256 CONSTANT text := '"+new['sha'](body(text))+"'" in source,key
  else:
   kept=set(body(old['expected'][key]).split('\n'))
   assert all(line in source for line in body(text).split('\n') if line not in kept),key
 for key in reception_acl:assert reviewed[key]=='REVOKE ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' FROM PUBLIC;',key
if with_basis:
 # Every body, guard or writer, is the literal text of the last reviewed migration that defines it.
 registered=pathlib.Path('supabase/migrations/20261226700000_registered_supply_basis.sql').read_text()
 rescission=pathlib.Path('supabase/migrations/20261227100000_supplier_termination_same_day.sql').read_text()
 assert new['sha'](registered)=='d8b761feda13fe2c408a1593d400b61419174d3bda68905f89c257e0a16562df'
 assert new['sha'](rescission)=='b4d7efcf016efb5b5dedb4c11e28a9a13b638c6219a02b82b39433794feb5f3f'
 basis_definitions={
  ('gridex_brp_changes', 'FUNCTION', 'registered_ground_v1(uuid, text, text, text, timestamp with time zone)'):'4d4041485d36ee7ea2bdecd562f82d8307718360c2d64a9243652749cf5d1ced',
  ('gridex_brp_changes', 'FUNCTION', 'registered_point_direction_v1(public.metering_points, public.customer_contracts)'):'bbc9473d8857fa412dbff89811d84cbb95545f707ecec046e6e93b659a68bb56',
  ('gridex_supply_rescission', 'FUNCTION', 'calendar_cutoff_v1(timestamp with time zone, timestamp with time zone)'):'b9791c1bae7850412c2fe9373707f4846e3748d7e28ce7245497933bcfab194d',
  ('gridex_supply_rescission', 'FUNCTION', 'original_may_be_sent_v1(gridex_supply_rescission.outbound_operations, boolean)'):'56b30dbae0aa3161ad090251b73a31f8017d4d1b5e7f38fd81fb622b5ca21f0f',
  ('gridex_brp_sources', 'FUNCTION', 'registry_basis_v1(uuid, text, text, text, text, timestamp with time zone, uuid)'):'400a1fdcc065f720ec62d7dead8d8b96d18538b8d086146439c579b278154993',
  ('gridex_brp_changes', 'FUNCTION', 'registered_brp_v1(uuid, text, text, text, text, timestamp with time zone)'):'408eedfc4398a2108431925ac5c58a4bfba9a4edcdbfd2a0eadb35dda6033596',
  ('public', 'FUNCTION', 'gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date)'):'b318c6eeb9d1919a5387531cc32b60c9538fef0c7042e6c9369a707f733db249',
  ('gridex_supply_rescission', 'FUNCTION', 'termination_blocks_v1(gridex_supply_rescission.artifacts)'):'e259427f60246c8fbd778b6279b8de845f86b02bd34154155c4eeb0c06afff80',
  ('gridex_supply_rescission', 'FUNCTION', 'registered_source_v1(gridex_supply_rescission.artifacts, uuid)'):'e0895865608c7afa6524b330969d493af0809f600b17a0f7a5b3c14beda61dc0',
  ('gridex_supply_rescission', 'FUNCTION', 'source_basis_v1(gridex_supply_rescission.artifacts, uuid)'):'a66b11476f5622362b8958dd7bd6ce080f1cbed20b4721b0eef96f1f147bb653',
  ('gridex_ai_processing', 'FUNCTION', 'header_tenant_basis_v1(uuid, text, text)'):'9cb41fa36b58bcafed1e1beaa42f826158735e733f2125a1ae39d9680a74438c',
  ('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)'):'e7cc65e6061df77f50fa6476f6d628f5d114ef614d7f9749e357cf933076430f',
  ('gridex_brp_changes', 'FUNCTION', 'supply_network_v1(uuid, text, text, text)'):'794ff21b87d1e92b8aa24010d3c9030c954e7d9d31f69fc8182b6ebdb7892a18',
  ('gridex_brp_changes', 'FUNCTION', 'registered_contract_brp_v1(uuid, uuid, text, uuid, uuid, uuid, timestamp with time zone)'):'f74c12492f9681733fd0ed243590617f5931a19d702822118dca37aca2c10808',
  ('gridex_brp_declaration_intake', 'FUNCTION', 'scope_v1(uuid, text, uuid, uuid, text, text)'):'f75d88346200f6ac8637747b64dd3698430a5e9fe567f206b077092b17cdd566',
  ('gridex_brp_sources', 'FUNCTION', 'new_supply_source_v1(uuid, uuid, uuid, text, text, uuid, uuid, uuid, timestamp with time zone)'):'a50ae4e065d64c3ce971e165df227780ea219230aad452fbaefb9231000ccda2',
  ('gridex_contract_source_intake', 'FUNCTION', 'registered_v1(gridex_contract_source_intake.artifacts)'):'a1d5780d85f60cacf8c349ea7970af0227f9cfa106b0c4d40bc045f7939b2bad',
  ('gridex_contract_source_intake', 'FUNCTION', 'receipt_v1(gridex_contract_source_intake.artifacts)'):'38bcc096d6a5be8ce245d41bf0ed63278e3151666ef2149c6dfa327abb05b338',
  ('gridex_contract_source_intake', 'FUNCTION', 'scope_v1(uuid, uuid, text, text)'):'e0c9b0e25d7dd3e52fbd887b7842bb861132a66162a7ab89332661f9cdaf441f',
  ('gridex_metering_method_changes', 'FUNCTION', 'contract_request_basis_v1(uuid, uuid, uuid, text, text)'):'e8ce5e239af693816e68a33dfcf6b65b94b44869b9b82e195271cb86481d24c0',
  ('gridex_received_sources', 'FUNCTION', 'switch_brp_source_basis_v1(uuid, uuid, uuid, text)'):'4277c8d533241f1688107be083d746fcbdac1c68c9b33581bb8f26b68cff1a0e',
  ('gridex_supply_rescission', 'FUNCTION', 'other_original_v1(gridex_supply_rescission.artifacts)'):'4c2a7655b6307b6d4c380d07e5c740b5a46a97a361e4ec767dc11415a4578b79',
  ('gridex_supply_rescission', 'FUNCTION', 'send_day_block_v1(gridex_supply_rescission.artifacts, timestamp with time zone)'):'c3836a87f7d5e47b0f2d399d7eae80a2a0712536f2046f0eb70579ede5db0342',
  ('gridex_supply_rescission', 'FUNCTION', 'mandate_current_v1(uuid, uuid, boolean)'):'de9e9684e6045dc0a925ec28e19e43238d83e646482eea0da1c206240aebb5be',
 }
 assert list(basis_definitions)==basis_keys
 for key,digest in basis_definitions.items():
  text=settled[key]
  assert new['sha'](text)==digest,key
  name=key[0]+'.'+key[2].split('(')[0]+'('
  assert body(text) in (rescission if 'FUNCTION '+name in rescission else registered),key
 for key in basis_acl:assert reviewed[key]=='REVOKE ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' FROM PUBLIC;',key
 # The function released from the guards is still installed and pinned by the writer closure.
 assert ('gridex_ai_processing', 'FUNCTION', 'header_company_basis_v1(uuid, text, text, text)') in basis_writer_only
 # The public function loses the default grants exactly as its migration says.
 basis_revoke='REVOKE ALL ON FUNCTION public.gridex_rescission_bars_v1(uuid, uuid, uuid, date, boolean, date) FROM PUBLIC, anon, authenticated, service_role;'
 assert "'public.gridex_rescission_bars_v1(uuid,uuid,uuid,date,boolean,date)'" in rescission and "'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role'" in rescission
if with_corrected:
 # Every changed or new body is the literal text of its reviewed migration, or the preceding body with exactly the
 # edits which that migration makes.
 sources={path:pathlib.Path(path).read_text() for path in ['supabase/migrations/20261230000000_correct_customer_sources.sql', 'supabase/migrations/20261230500000_future_customer_declaration_start.sql', 'supabase/migrations/20261230800000_ediel_held_permission_answer.sql', 'supabase/migrations/20261231000000_ediel_close_history_permission_locally.sql']}
 assert [new['sha'](value) for value in sources.values()]==['41289425a00ae0f02c8cf375aaa9ad052547fe94699f6397bb7ab43930ac7a6c', '411cfb583e1f9e4a4f0eee2781c55ab86c3edf941e1fb2b8de0ae5adab7112d7', '83383ef48eb9bd159ab4b2446d37b6770d3b5ed491f6bef2c2dd6c77e719e292', '99c0b40793c5b394aff269c56b16d90fcb3c2ff6d83447f809678efa671ec79f']
 correct,future,held,closure=sources.values()
 for key in [closed,intact,*corrected_new,*corrected_changed[:8],corrected_again[2]]:
  assert body(reviewed[key]) in (closure if key==closed else future if 'claims_valid_v1' in key[2] else correct),key
 # The signature, language, security and settings of a changed function stay as they were.
 header=lambda text:text.split(' AS $',1)[0]
 for key in [*corrected_changed,*corrected_again]:assert header(reviewed[key])==header(settled[key]),key
 edits={}
 for routine,before_sha,after_sha,before_text,after_text in re.findall(r"ARRAY\['gridex_service_permission\.(z13_[a-z0-9_]+)\([^']*\)',\s*'(\w{64})', '(\w{64})',\s*\$old\$(.*?)\$old\$,\s*\$new\$(.*?)\$new\$\]",closure,re.S):
  edits[routine]=([(before_text,after_text)],before_sha,after_sha)
 assert sorted(edits)==['z13_covering_v1','z13_sites_covered_v1']
 effects,scope=held.split("  v_body := pg_get_functiondef('gridex_ediel_ack_replay.prodat_permission_scope_projection_v2(uuid,text,uuid,text)'::regprocedure);",1)
 effects=effects.split("  FOR v_old, v_new IN VALUES\n",1)[1].split("  LOOP\n",1)[0]
 effect_edits=re.search(r"^    \('([^']*)', '([^']*)'\),\n    \('([^']*)',\n     \$new\$(.*?)\$new\$\),\n    \(\$old\$(.*?)\$old\$, '([^']*)'\)\n$",effects,re.S).groups()
 edits['committed_permission_effects_v1']=([effect_edits[0:2],effect_edits[2:4],effect_edits[4:6]],None,None)
 anchor,insertion=re.search(r"v_old := \$old\$(.*?)\$old\$;\n  v_new := v_old \|\| \$new\$(.*?)\$new\$;",scope,re.S).groups()
 edits['prodat_permission_scope_projection_v2']=([(anchor,anchor+insertion)],None,None)
 for key in [*corrected_changed[8:],*corrected_again[:2]]:
  pairs,before_sha,after_sha=edits[key[2].split('(')[0]]
  text=settled[key]
  assert before_sha in (None,new['sha'](body(text))) and after_sha in (None,new['sha'](body(reviewed[key]))),key
  for before_text,after_text in pairs:
   assert text.count(before_text)==1,before_text
   text=text.replace(before_text,after_text,1)
  assert reviewed[key]==text,key
 for key in [*corrected_acl,intact_acl]:
  executor='\nGRANT ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' TO postgres;' if key==intact_acl else ''
  assert reviewed[key]=='REVOKE ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' FROM PUBLIC;'+executor,key
if with_replies:
 # The new bodies are the literal text of the reviewed migration. The two changed ones are the bodies of the preceding
 # capture with exactly the edits which it makes, after its own check of their fingerprints.
 replies=pathlib.Path('supabase/migrations/20270102213000_ediel_reply_routes_from_registry.sql').read_text()
 assert new['sha'](replies)=='8d691637911b4ee3296f40b812292687f9b55c2b5c88f8f263c081b400eeae96'
 for key in replies_new:assert body(reviewed[key]) in replies,key
 for key in replies_acl:assert reviewed[key]=='REVOKE ALL ON FUNCTION '+key[0]+'.'+key[2][9:]+' FROM PUBLIC;',key
 for call in ['reply_family_v1(text,text)','reply_route_current_v1(public.ediel_route_profiles,text)','reply_reference_matches_v1(public.ediel_route_profiles,text,text,text)']:
  assert 'REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.'+call+' FROM PUBLIC, anon, authenticated, service_role;' in replies,call
 fingerprints=dict(re.findall(r"\('([a-z_.0-9]+)\([^']*\)','(\w{64})'\)",replies))
 reply_edits=[(which=='true',before_text,after_text) for which,before_text,after_text in re.findall(r"\((true|false),\$t\$(.*?)\$t\$,\$t\$(.*?)\$t\$\)",replies,re.S)]
 assert [which for which,_,_ in reply_edits]==[True,True,True,False] and len(fingerprints)==4
 preceding=new['blocks'](subprocess.check_output(['git','show','b119d644c23db79ceab0155402c766cb594c5da6:supabase/schema.sql'],text=True))
 for key in [selector,replies_scope]:
  text=preceding[key]
  assert new['sha'](body(text))==fingerprints[key[0]+'.'+key[2].split('(')[0]],key
  for which,before_text,after_text in reply_edits:
   if which!=(key==selector):continue
   assert text.count(before_text)==1,before_text
   text=text.replace(before_text,after_text,1)
  assert reviewed[key]==text,key
 # A route of any other family is compared as before: the first branch is the condition that both bodies had.
 matches=reviewed[replies_new[2]]
 assert "CASE WHEN p.message_family IS DISTINCT FROM 'EDIEL_ACK' THEN p.application_reference IS NOT DISTINCT FROM p_application\n" in matches
# The declaration guard forward, which runs after these replacements, creates this function. Its ROOT body is a later step.
corrected_installed=[key for key in corrected_changed if key!=new['declaration_guard_function']]
assert len(corrected_installed)==len(corrected_changed)-1
for state in (old,new):
 replacements=state['current_guard_replacements']()
 keys=[('gridex_ediel_ack_guide','FUNCTION','message_reference_profile_violation_v1(text)'),
       ('gridex_utilts_binding','FUNCTION','validate_decimal_source_v2(jsonb, jsonb, text)')]
 if state is new:keys.append(selector)
 if state is new and with_utc:keys.append(utc)
 if state is new and with_recovery:keys.append(recovery)
 if state is new and with_selection:keys.append(selection)
 if state is new and with_readable:keys+=[readable,*readers,core]
 if state is new and with_reception:keys+=[*reception_new,*reception_changed]
 if state is new and with_basis:keys+=basis_keys
 if state is new and with_recipient:keys+=[*recipient_new,*recipient_changed]
 if state is new and with_corrected:keys=[closed]+keys+[*corrected_new,*corrected_installed]
 if state is new and with_replies:keys+=[*replies_new,replies_scope]
 if state is new and with_collection11:keys=[*collection11_first,*keys,*collection11_rest]
 acls=([readable_acl] if with_readable else [])+(reception_acl if with_reception else [])+(basis_acl if with_basis else [])
 assert replacements==([state['expected'][('-','SCHEMA','gridex_ediel_responses')]] if state is new and with_collection11 else [])+[state['expected'][k].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1) for k in keys]+[state['expected'][k] for k in acls if state is new]+([basis_revoke] if state is new and with_basis else [])+([*[state['expected'][k] for k in [*recipient_acl,usage]],
  'GRANT CREATE ON SCHEMA public TO gridex_ediel_retention_owner;','SET LOCAL ROLE gridex_ediel_retention_owner;',
  state['expected'][transition].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1),
  'RESET ROLE;','REVOKE CREATE ON SCHEMA public FROM gridex_ediel_retention_owner;'] if state is new and with_recipient else [])+([*[state['expected'][k] for k in corrected_acl],'SET LOCAL ROLE gridex_ediel_retention_owner;',
  state['expected'][intact].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1),state['expected'][intact_acl],'RESET ROLE;'] if state is new and with_corrected else [])+([state['expected'][k] for k in replies_acl] if state is new and with_replies else [])+([*[state['expected'][k] for k in collection11_acl],'REVOKE ALL ON FUNCTION public.gridex_z13_prior_purposes_v1(uuid, uuid, text, text, uuid[]) FROM PUBLIC, anon, authenticated;'] if state is new and with_collection11 else [])
if with_utc:
 new['function_keys'].remove(utc)
 try:new['current_guard_replacements']()
 except RuntimeError as err:assert 'guard definition missing' in str(err)
 else:raise AssertionError('unqualified Z04 guard admitted')
 new['function_keys'].add(utc)
if with_recovery:
 new['function_keys'].remove(recovery)
 try:new['current_guard_replacements']()
 except RuntimeError as err:assert 'guard definition missing' in str(err)
 else:raise AssertionError('unqualified recovery guard admitted')
 new['function_keys'].add(recovery)
if with_selection:
 new['function_keys'].remove(selection)
 try:new['current_guard_replacements']()
 except RuntimeError as err:assert 'guard definition missing' in str(err)
 else:raise AssertionError('unqualified selection guard admitted')
 new['function_keys'].add(selection)
if with_readable:
 for key in [readable,*readers,*(reception_new+reception_changed if with_reception else []),*([key for key in basis_keys if key not in basis_writer_only] if with_basis else []),*([*recipient_new,*recipient_changed,transition] if with_recipient else []),*([closed,intact,*corrected_new,*corrected_installed] if with_corrected else []),*([*replies_new,replies_scope] if with_replies else []),*([key for key in [*collection11_first,*collection11_rest] if key not in collection11_writer_only] if with_collection11 else [])]:
  new['function_keys'].remove(key)
  try:new['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified guard admitted',key))
  new['function_keys'].add(key)
new['function_keys'].remove(selector)
try:new['current_guard_replacements']()
except RuntimeError as err:assert 'guard definition missing' in str(err)
else:raise AssertionError('unqualified selector admitted')
if with_collection12:
 new['function_keys'].add(selector)
 # literal: the text of the migration. edited: that migration builds it from an earlier body.
 collection12_pins={
  ('gridex_ack_authority', 'FUNCTION', 'prodat_envelope_edition_v1(jsonb, text)'):('a90e21c4330ad0f682fa94b4143fa07d1a9b2ca931a3c0086194f3c5b35ec0fb','edited',['20270120500000']),
  ('gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'):('be89f084bea95bd7e2915a2a8a32b4a29e4aee66b9bea3e63d73582e6df99d31','literal',['20270120500000']),
  ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_projection_version_v1(text)'):('87d15ebade25626a822413ea05e3c72e5de0b7d81a6cdec998e6c05d4ed15424','edited',['20270120500000']),
  ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_receipt_v1(uuid, text, uuid, uuid)'):('47c876ce2aded6f75ce63b9e6c4ae61054c5336e722533eed12d3f9696b77908','edited',['20270120500000']),
  ('gridex_ack_authority', 'FUNCTION', 'source_match_v1(jsonb, jsonb)'):('2feb5a6abf961a26ac33e011c8c9f223dab244ef580702049a336b768ae7e2d0','edited',['20270120500000']),
  ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_scoped_outcomes_v1(text, text)'):('a97efed592f331b89e619dd69785e74e8828e316b5a4bae14cbe3e4347ebe969','edited',['20270120500000']),
  ('gridex_bilateral_customer_sources', 'FUNCTION', 'classified_source_claims_wallclock_v1(uuid, uuid, uuid, uuid, uuid)'):('b12f406bd21bf139de13b1d7d1a5a5e04daa35a4f41a0a0bdbfcd221991c9d7d','edited',['20270120576001']),
  ('gridex_bilateral_customer_sources', 'FUNCTION', 'source_claims_v1(uuid, uuid, uuid, uuid, uuid)'):('dd3831df6a22c991f08cc65b3998491258fd0a4ca2a6d50d5ac96f8d742cf014','edited',['20270120576001']),
  ('gridex_received_sources', 'FUNCTION', 'lock_period_switch_v1(uuid, uuid, uuid)'):('c2554676408dd0197942d554d2ff2694382749765d51c893f2b1dc2521ecb6ac','literal',['20270120576001']),
  ('gridex_contract_source_intake', 'FUNCTION', 'current_v1(uuid, text, uuid)'):('888bc7bf53009b74f70ea3e1b1e6b06585c38a176f3faecbee16b63f9d17d62a','edited',['20270120576001']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v2(text, text, jsonb)'):('427ce36884631704d54af774910b0e27c34ef309d355f1a8a2a3e147546c872c','edited',['20270120500000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_wire_responses_v1(text, jsonb)'):('f6ea5800cd157a79b732a33c16e24ccb8c9c69072187f4929f961dff44afcd99','edited',['20270120500000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'same_decision_v1(public.ediel_messages, uuid, text)'):('863fa591480cbadd2c3dd3086e4e686fe7b6d270f0b255f863c6277de17ac19d','literal',['20270120566001']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'require_prodat_scope_v1(public.ediel_messages)'):('0a41fdbfb11ccf56de75410397d85d99000d5efa9b2d382572b670b13b58e370','edited',['20270120500000', '20270120566001']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'unused_unh_violation_v1(text, text)'):('5d496e855a2f341ee3482a729747ed26076bc3ef4d3f47dccc0391dbc6e3364d','edited',['20270120500000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'expired_v1(public.ediel_messages, public.ediel_messages)'):('5de719eed3d067cd7316427fe0a0dff37721a7356138c705cd0aebf45b19fbc7','literal',['20270120566001']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'read_scope_v2(uuid, text, uuid, text, uuid, text, text)'):('065eadd9934dce06b6fcf857bf8af4429f92585b5794e0ee825cdc930efcaec2','edited',['20270120566001']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'ledger_v1(public.ediel_messages)'):('ce5ed49f4f3f455cb83577ee73b1800b73dfff8e76d4aa9def4b4d8aa5b43b36','literal',['20270120566001']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'require_readonly_prodat_ledger_v2(public.ediel_messages)'):('c76a564cc526904a71d862b231e6ca1c091a0d79e2c0cfc2c61847f5c6e4ae90','edited',['20270120500000', '20270120566001']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_profile_v1(public.ediel_messages, jsonb)'):('da1758f730d3beef6eb2afd8b896a635e443b09f5c8ec55ccd29e41570a7ebdf','literal',['20270120519000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'):('81b979febd8a4492c35fbb51dcacddf810f8956103a73f607b5b6e4cfad7d8fb','edited',['20270120519000', '20270120566001']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'renew_v1(public.ediel_messages, public.ediel_messages)'):('6f952964ac63073ee5ed057adfb6c69ddc09532f8ccae97c56272581f582e1c0','literal',['20270120566001']),
  ('public', 'FUNCTION', 'gridex_ediel_header_edition_expired_v1(uuid, uuid)'):('913bf3385e0e401fdb49123075a65cd8ac3b8f9739ee296c6e90de4eeda956d8','literal',['20270120566001']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'retired_outbox_v1()'):('a7ed70a5e4ac3a895add21881d3091c83de70017355c6687150a11f3450dee44','edited',['20270120566001', '20270120567001']),
  ('gridex_ediel_outbound_owner', 'FUNCTION', 'prepare_before_fresh_ack_envelope_v1(jsonb)'):('e7c1fc3b5e0d8662cb07c01d9622198b576412c19487426a04d96e226a57cdb2','edited',['20270120500000']),
  ('gridex_ediel_responses', 'FUNCTION', 'receipt_instant_v1(public.ediel_messages, timestamp with time zone)'):('6bbeaaac56420a67ed0f8acf242b819aa6ff8780de553b009ac736811a5d4704','literal',['20270120540400']),
  ('gridex_ediel_responses', 'FUNCTION', 'require_response_source_role_v1(uuid, text, uuid)'):('8857fde68cf1258dee6e101b417ff9bd86c30138c0259f51701bfd8b0e432295','edited',['20270120540400']),
  ('gridex_ediel_source_rules', 'FUNCTION', 'pack_effective_v1(uuid, text, date)'):('ca12ca59721f10007ea845c1c55050984dd368a83c846ee4d35b4a3a64c3b06d','edited',['20270120510000']),
  ('gridex_received_sources', 'FUNCTION', 'received_prodat_spacing_v1(text)'):('09df952e45d6208fa3f32433d69dfe973704f89d635cc52f1275b7d50bd7e57f','literal',['20270120563001']),
  ('gridex_received_sources', 'FUNCTION', 'permission_partition_wire_v1(text)'):('e1f40afad68e76940da8abf18a5dd5a150d9ccef568f10f2585c5762e3a60f7f','edited',['20270120541700', '20270120563001']),
  ('gridex_received_sources', 'FUNCTION', 'planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'):('d60fa138ad21eadfd7709f7f99fbd7e50a7ec43e0460e8eb6e8f7b3952451702','edited',['20270120577101']),
  ('gridex_received_sources', 'FUNCTION', 'supply_wire_for_scope_v1(text, jsonb)'):('38aa2edc9c516d3cae17fc4eca7f05def8ab22581487428726c17d641780cec4','edited',['20270120541600', '20270120563001']),
  ('gridex_received_sources', 'FUNCTION', 'technical_prodat_spacing_v1(text)'):('95744348cef53e01821399ae0683567437ad5f7ec60ab54509498e38de7d35ac','edited',['20270120573001']),
  ('gridex_regulated_supply', 'FUNCTION', 'late_link_matches_v1(public.ediel_messages, jsonb, uuid)'):('4b01f92dee689fe42c4bf35c80dd02093425cfa7b31e7a15f7f9343191085797','literal',['20270120541600']),
  ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text)'):('5a3783791b15fdb1730f2525fa8f716d94775acadd70ed213b2912dc685c1930','edited',['20270120542000']),
  ('public', 'FUNCTION', 'resolve_canonical_ediel_rule_pack(text, text, text, text, text, date)'):('bb27e3e615b5493ffdd82b98c8590b41e52d4fa73dc324a6b810268d0c334f91','edited',['20270120510000']),
  ('gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'):('c4c02b1eade671da8d1da4e3bfae91a78914a40125a07cdc7fedf66f00ee205c','edited',['20270120500000', '20270120563001']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'own_source_capability_v1(public.ediel_messages, jsonb, jsonb)'):('bcb4b12ae2feb08ebe269dbdd50c584ad2a7c7870f92c5fb94d8b39fb69b60d1','edited',['20270120541600']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('05233c8718ee3d5d52f05b901014ef1e7b72dbb7f20b02e8ab80758930366f23','edited',['20270120500000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'message_reference_profile_violation_v1(text)'):('7f693390e33fe0aeefac1194959802d9d153c441791eb29faa7d240a58404c76','edited',['20270120500000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'):('6d681a1a002530f5e10f1ddcc27e419bd81c6c28a6a8b977b60ac55075d9c61d','edited',['20270120500000', '20270120563001']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'):('40f6ef816b84d9812e0e91f15b06053170dbe787f75be8cbbfcdce5e12a29042','edited',['20270120563001']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'):('c07b2d0e933d1bf129dc53b4620e6b48b5696e7f2d7aa6a8aee6f6fea9f224b6','edited',['20270120563001']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'create_scope_v2(uuid, text, uuid, text, uuid, text, text, text, text, jsonb, jsonb)'):('53c4486ec1aeb41267c130f640cfe8b4ef9ccc3bef413995095569441d0768cd','edited',['20270120540400', '20270120566001']),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'read_business_original_v1(uuid, text, uuid, uuid, text, uuid, text)'):('4813b997df96e4351d99c1d6bf0e509b735c83419bcfae27d027847b490d2105','edited',['20270120540400']),
  ('gridex_ediel_inbound_context', 'FUNCTION', 'derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'):('88094529067a995b33d8ef6b67203a54a6f7e34f877a314ae5988dc7038c31ec','edited',['20270120563001', '20270120573001']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'require_contrl_v1(public.ediel_messages)'):('721c081480ee277d299f427ad7d561d05b1dfd808bacd18ef0ef36ba3f0406d8','edited',['20270120540500']),
  ('gridex_received_sources', 'FUNCTION', 'committed_permission_effects_v1(uuid, uuid, integer[])'):('362e9cefbd90ceb268f60e19081d5420e5f2cbdd5217f927c3ec7a00ab4af7a5','edited',['20270120541700']),
  ('gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'):('57a010ceb2cb7f9a12f0c04c52e8802818c2efce36a16c46d20013462abeed18','edited',['20270120563001']),
  ('gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('6329987a678f0d06401d36d08c2f898416044f59b2d6bdc7f447801626488c2c','edited',['20270120576001']),
  ('gridex_supply_rescission', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('1b3d132338e64e7b6f62defffa222b9fdc33e24407fca25c1bf87965e927ab20','edited',['20270120510000']),
  ('gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'):('f24e2c99a04540c99edd9ce28c411c7e5c0bf7426b993d67b0b8c7a16f0934eb','edited',['20270120563001', '20270120573001']),
  ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_v1(uuid, uuid, text)'):('2e02b67478ff2870eb74632297d9c0e351461e5356ec98f3a21a2f2b6deb7863','literal',['20270120542000']),
 }
 collection12_installed=[('gridex_ack_authority', 'FUNCTION', 'prodat_envelope_edition_v1(jsonb, text)'),
 ('gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'),
 ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_source_projection_version_v1(text)'),
 ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_receipt_v1(uuid, text, uuid, uuid)'),
 ('gridex_ack_authority', 'FUNCTION', 'source_match_v1(jsonb, jsonb)'),
 ('gridex_ack_authority', 'FUNCTION', 'prodat_physical_scoped_outcomes_v1(text, text)'),
 ('gridex_bilateral_customer_sources', 'FUNCTION', 'classified_source_claims_wallclock_v1(uuid, uuid, uuid, uuid, uuid)'),
 ('gridex_bilateral_customer_sources', 'FUNCTION', 'source_claims_v1(uuid, uuid, uuid, uuid, uuid)'),
 ('gridex_received_sources', 'FUNCTION', 'lock_period_switch_v1(uuid, uuid, uuid)'),
 ('gridex_contract_source_intake', 'FUNCTION', 'current_v1(uuid, text, uuid)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v2(text, text, jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_wire_responses_v1(text, jsonb)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'same_decision_v1(public.ediel_messages, uuid, text)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'require_prodat_scope_v1(public.ediel_messages)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'unused_unh_violation_v1(text, text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'expired_v1(public.ediel_messages, public.ediel_messages)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'read_scope_v2(uuid, text, uuid, text, uuid, text, text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'ledger_v1(public.ediel_messages)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'require_readonly_prodat_ledger_v2(public.ediel_messages)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'reply_profile_v1(public.ediel_messages, jsonb)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'renew_v1(public.ediel_messages, public.ediel_messages)'),
 ('public', 'FUNCTION', 'gridex_ediel_header_edition_expired_v1(uuid, uuid)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'retired_outbox_v1()'),
 ('gridex_ediel_outbound_owner', 'FUNCTION', 'prepare_before_fresh_ack_envelope_v1(jsonb)'),
 ('gridex_ediel_responses', 'FUNCTION', 'receipt_instant_v1(public.ediel_messages, timestamp with time zone)'),
 ('gridex_ediel_responses', 'FUNCTION', 'require_response_source_role_v1(uuid, text, uuid)'),
 ('gridex_ediel_source_rules', 'FUNCTION', 'pack_effective_v1(uuid, text, date)'),
 ('gridex_received_sources', 'FUNCTION', 'received_prodat_spacing_v1(text)'),
 ('gridex_received_sources', 'FUNCTION', 'permission_partition_wire_v1(text)'),
 ('gridex_received_sources', 'FUNCTION', 'planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamp with time zone, timestamp with time zone)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_wire_for_scope_v1(text, jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'technical_prodat_spacing_v1(text)'),
 ('gridex_regulated_supply', 'FUNCTION', 'late_link_matches_v1(public.ediel_messages, jsonb, uuid)'),
 ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text)'),
 ('public', 'FUNCTION', 'resolve_canonical_ediel_rule_pack(text, text, text, text, text, date)'),
 ]
 collection12_acl=[('gridex_ack_authority', 'ACL', 'FUNCTION prodat_envelope_edition_v1(tokens jsonb, family text)'),
 ('gridex_ack_authority', 'ACL', 'FUNCTION prodat_original_edition_v1(raw text, family text)'),
 ('gridex_ack_authority', 'ACL', 'FUNCTION prodat_physical_source_projection_version_v1(raw text)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION lock_period_switch_v1(p_company uuid, p_period uuid, p_contract uuid)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION same_decision_v1(m public.ediel_messages, old_id uuid, old_hash text)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION expired_v1(a public.ediel_messages, s public.ediel_messages)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION ledger_v1(m public.ediel_messages)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION reply_profile_v1(m public.ediel_messages, profile jsonb)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION renew_v1(m public.ediel_messages, s public.ediel_messages)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_header_edition_expired_v1(p_company_id uuid, p_message_id uuid)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION retired_outbox_v1()'),
 ('gridex_ediel_responses', 'ACL', 'FUNCTION receipt_instant_v1(m public.ediel_messages, p_now timestamp with time zone)'),
 ('gridex_ediel_responses', 'ACL', 'FUNCTION require_response_source_role_v1(c uuid, env text, source_id uuid)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION received_prodat_spacing_v1(source_text text)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION technical_prodat_spacing_v1(source_text text)'),
 ('gridex_regulated_supply', 'ACL', 'FUNCTION late_link_matches_v1(m public.ediel_messages, own jsonb, ground_id uuid)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, OUT checked_contract jsonb, OUT checked_tokens jsonb)'),
 ]
 collection12_released=[('gridex_bilateral_prodat', 'ACL', 'FUNCTION guide_applies_v1(p_version text, p_revision text, p_day date)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'guide_applies_v1(text, text, date)'),
 ]
 collection12_readers=['gridex_ack_authority.prodat_envelope_edition_v1', 'gridex_ack_authority.prodat_original_edition_v1', 'gridex_ediel_header_negative_birth.reply_profile_v1', 'gridex_ediel_header_negative_birth.same_decision_v1', 'gridex_received_sources.lock_period_switch_v1', 'gridex_received_sources.received_prodat_spacing_v1', 'gridex_received_sources.technical_prodat_spacing_v1']
 before,after=new['expected'],current['expected']
 added={*collection12_acl,*(key for key in collection12_pins if key not in new['selected'])}
 assert len(added)==34 and current['selected']==(new['selected']|added)-set(collection12_released) and set(collection12_released)<=new['selected']
 assert len(current['selected'])==1097 and current['relation_keys']==new['relation_keys']
 assert current['reader_names']==new['reader_names']|set(collection12_readers) and not new['reader_names']&set(collection12_readers)
 assert {key for key in new['selected']&current['selected'] if before.get(key)!=after.get(key)}=={key for key in collection12_pins if key in new['selected']}
 assert current['guard_catalog_sha256']=='70c4d9207bd333871f1d1cbd4ac102298ed77b54c514b92aa1f9dbd2238654c9'
 origins={path.split('/')[-1][:14]:pathlib.Path(path).read_bytes().decode() for path in ['supabase/migrations/20270120500000_prodat_ack_editions.sql', 'supabase/migrations/20270120510000_prodat_27a_registry.sql', 'supabase/migrations/20270120519000_prodat_negative_reply_edition.sql', 'supabase/migrations/20270120540400_response_own_identity_at_receipt.sql', 'supabase/migrations/20270120540500_ediel_contrl_original_lookup.sql', 'supabase/migrations/20270120541600_late_supply_ground.sql', 'supabase/migrations/20270120541700_ediel_held_ending_review.sql', 'supabase/migrations/20270120542000_term0208_hourly_source.sql', 'supabase/migrations/20270120563001_received_prodat_blank_endings.sql', 'supabase/migrations/20270120566001_prodat_renew_unsent_header.sql', 'supabase/migrations/20270120567001_ediel_outbox_row_hold.sql', 'supabase/migrations/20270120573001_prodat_technical_parties.sql', 'supabase/migrations/20270120576001_ediel_lock_order.sql', 'supabase/migrations/20270120577101_planned_move_out_market_day.sql']}
 for key,(digest,origin,migrations) in collection12_pins.items():
  text=after[key]
  assert current['sha'](text)==digest and before.get(key)!=text,key
  assert origin in ('literal','edited'),key
  for migration in migrations:
   if origin=='literal':assert body_text(text) in origins[migration],key
   else:assert key[2].split('(')[0] in origins[migration],key
  # No guard loses its fixed search path or changes between caller and definer rights.
  head=text.split(' AS $',1)[0]
  assert re.search(r"\bSET search_path TO ",head) or key in [ ],key
  if key in before:assert (' SECURITY DEFINER' in head)==(' SECURITY DEFINER' in before[key].split(' AS $',1)[0]),key
 # Nothing is opened to signed-in or anonymous callers. One function is open to the service role.
 for key in collection12_acl:
  assert after[key].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in after[key] and not re.search(r' TO (?:anon|authenticated|PUBLIC)\b',after[key]),key
  assert (' TO service_role;' in after[key])==(key[0]=='public'),key
 assert [key[2].split('(')[0] for key in collection12_acl if key[0]=='public']==['FUNCTION gridex_ediel_header_edition_expired_v1']
 # The installation is the preceding one with the current bodies, without the released function, and with the new ones after its last body.
 install=lambda state,key:state['expected'][key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
 gone,gone_acl=collection12_released if collection12_released[0][1]=='FUNCTION' else collection12_released[::-1]
 position={install(new,key):key for key in before if key[1]=='FUNCTION'}
 planned=[]
 for statement in new['current_guard_replacements']():
  if statement in (install(new,gone),before[gone_acl]):continue
  planned.append(install(current,position[statement]) if statement in position else statement)
  if position.get(statement)==collection11_rest[-1]:planned+=[install(current,key) for key in collection12_installed]
 planned+=[*[after[key] for key in collection12_acl],'REVOKE ALL ON FUNCTION public.gridex_ediel_header_edition_expired_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;']
 assert current['current_guard_replacements']()==planned and len(planned)==len(new['current_guard_replacements']())-2+36+17+1
 assert not any('guide_applies_v1' in statement for statement in planned)
 for key in collection12_installed:
  current['function_keys'].remove(key)
  try:current['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified guard admitted',key))
  current['function_keys'].add(key)
if with_collection13:
 # literal: the text of the migration. edited: that migration builds it from an earlier body.
 collection13_pins={
  ('gridex_bilateral_prodat', 'FUNCTION', 'unsent_start_h_v1(public.supplier_switch_requests, text)'):('04a6e539b09142b9175dd8c3e87fecea08f1abf95d7dcc77e740dbe205689202','literal',['20270120600200']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_replacement_v1(public.supplier_switch_requests, text, uuid, text, uuid)'):('0465107cb67b243f4ae5cd03c16158b56b1e6af77ed7a8eb896a891e96e2c6cd','literal',['20270120600200']),
  ('gridex_utilts_binding', 'FUNCTION', 'prepared_reading_v1(text, text)'):('76b9dc37066b65d657bb414208632eb92d897603cee2e4566f4ab01a3becf57d','literal',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'wire_tokens_by_split_v1(text, text, text, text, text, integer, integer)'):('4e86ed4871d071a812ada19fc8a2832d0fcccde6703c41e0dea846628abc70c6','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'wire_tokens_bounded_v1(text, integer)'):('e91fc68730daa7bfac5bafbcf1c63cb51232384859e0ac32f30561910006d747','edited',['20270120602000']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'outbound_capability_v1(uuid, uuid, text, text)'):('80a8c51e567fa54203c0d6b94cc89327cc7b037daa36e0e4451232df412dcc66','edited',['20270120600200']),
  ('gridex_e66_intake', 'FUNCTION', 'request_upgrade_state_v1(uuid)'):('081c38c5df76cb0a58ed8a38e4984cd006fa5c4d86ced869fade299a7994eced','literal',['20270120601000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'answer_groups_v1(jsonb)'):('0573a6bfd7c6aa8cb53a2f1124136b22c592e6fa388fd7c212da358ac3e119a6','literal',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'bound_prodat_response_before_domain_effects_v1(public.ediel_messages, public.ediel_messages)'):('8efc4f3657c44aec436a500c1ecd0f8df27b80a74c2340632fc364ba2b8c039a','edited',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'object_names_v1(jsonb)'):('f83e1035dfc8d49d88a9cc2041b6021fcdc09c269a0117fd64560c635319fa56','literal',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'objects_by_v1(jsonb, text)'):('46e6a8be7a3857f46adb2422e97db92aa114b422c17539bff33260691ff4257d','literal',['20270120602000']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'positive_service_scope_projection_v2(uuid, text, uuid, text, jsonb)'):('4c4a951c2b2a4f43d793b02ff1d6ad0f86c06239d23f71a6c947e204103d77fe','edited',['20270120618000']),
  ('gridex_ediel_common_header', 'FUNCTION', 'capture_source()'):('690e4a7d97c007b0216bc293463684960f1517df7b8fe32b0f43cf078cb87d69','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'prodat_reason_allowed_v1(text, text)'):('ee1bba8e9481bbe85349ddb4f1341b3fa844ff170cad81fcdad04835d388df30','literal',['20270120602000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_subtypes_v1(text)'):('c813cb0a8f42628dab4e5279c53ef12630d48c8f0fa62b6dfbd7d00105a382a5','literal',['20270120602000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'):('c6556967001900101c56bb1f5d73bccfc7dd1c12ce0279264003e44f905f6558','edited',['20270120602000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'subtype_evidence_v1(jsonb, jsonb)'):('6b5a2f5d503986562150f163ee64ec892558d699c3de12f67208d49028515d5d','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'prodat_installations_v1(jsonb)'):('04092f20aa95b5139e935e8f3f6c3359af8774b75dad24ec335588f5b3be53ac','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'prodat_answer_obstacle_v1(text, jsonb, jsonb)'):('cf4a53e4b80c6a3091e94317b97095310b111f46d426cf5ed7e1fc38d587d2f0','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'prodat_open_installations_v1(uuid, uuid)'):('8b8d97a63e39959f31402115739a1233ca428b257816f040ad847d9f603c85ce','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'record_prodat_answer_review_v1(uuid, uuid, boolean)'):('2ffef9a5017955adae2bee67e868a2d53582480e8fa5cdc4da1526d6b571bc95','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'supply_reception_period_v1(text, timestamp with time zone, timestamp with time zone)'):('38c4b6dcf24d8bbcb7bd309afc26e3503e50c0f745aeba54e3269ba1fc77ce7e','literal',['20261227000000']),
  ('gridex_received_sources', 'FUNCTION', 'supply_reception_objects_v1(text)'):('17da923b275d736d20f0bdb66032c245e3788c5143b49a3206cb978c401de1ea','edited',['20270120602000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'create_v1(uuid, text, uuid, uuid, uuid, text, text)'):('0ad258635b7d87310fa0132bf2ee285c2701b77b1ee58bfcac6f645fb858cd88','edited',['20270120602000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'first_subtype_group_v1(jsonb, jsonb)'):('7a60e594070a1700fea96b6a2b47dc28677424a17e54cf7335b47652f7fb1c03','literal',['20270120602000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope_segments_v1(text, text, text)'):('c4d2e844054c177f3b7df0ef33820ded8c7ce024e884569a559e82ada55e3b75','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'supply_wire_from_segments_v1(jsonb, jsonb)'):('a5a375daad25274e50d7d85107e254e45fcea317fb529c055788360d7aaaedb4','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'supply_wires_for_scopes_v1(text, jsonb)'):('d82cf76b6d0e9c7c6f5631bb72135b4c3faad7b57e7dc90b6812bd1c35c7dfc8','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'validate_prodat_application_v1(text, jsonb, jsonb, jsonb)'):('0be8052f07c7e5bf5419cb31694690b1cf337c75641877c64d33719dfc1698d0','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'committed_supply_effects_v1(uuid, uuid, integer[])'):('1f7a0dbd494375687185e0f80b148a6e4ecd11cbe51dded9005c99b8acfff1a2','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'open_object_selection_snapshot(uuid, text, timestamp with time zone)'):('ac41425bac290cdc8f1e376c3b4c9f010f76fa32acbd3cc33a781252ff1cc2d7','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'supply_wire_v1(text)'):('cbe86848ea2691a83bf4c52596362a2cfe3b2818dd6fc1fa3b699b0e216921bb','edited',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'prepare_readings_v1(text, boolean)'):('c6b9db6a476afe2fb4eb5457d50edebf03ea6f681950c5b369baebb53f81c641','literal',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'readings_key_v1(text[])'):('c3171a511e0f5985a9fdb64f42ad9cd2cd27a8b4b36ebd09cfc3cd5b89cb0623','literal',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)'):('5b73397d49cc1ea9e71b141d385d4dafb48e280f59474d394e1c70cf683778b8','literal',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'prepare_message_v1(uuid, boolean, text)'):('6c5a0e2f262009a185ffcdf2e3d3ee282636605d97ac19eeea4b9a5f8af8f1c5','literal',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'normal_switch_wire_v1(text)'):('54bb457575f9777635db62522a57599070d0ad70fdfa6eb3c2bdd06bfce90efc','edited',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'wire_tokens_v1(text)'):('eec34594ab26460fa75d91bc82b62935631d04d44ce594d04dd967b1e8578b5f','edited',['20270120601000', '20270120602000']),
  ('gridex_ack_authority', 'FUNCTION', 'wire_v1(text)'):('431a5fe7fb17d6da84d55d63d52e5b958def2c0bb5ca345535b4ebe5f837d4d3','edited',['20270120601000', '20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v1(text, text)'):('5e1c2177253448b4cb1c50769f989ca4a41e01be501341178c39a3806885c994','edited',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_outcomes_v2(text, text, jsonb)'):('911ee7c45617de5dc85da4f2fc26cd0d152481701ae037c7138f726664a65c36','edited',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'prodat_wire_responses_v1(text, jsonb)'):('6b50dd640f5e0ae71611b8e7cb2aebcb02a99da6cf608b1100d67448391c2c80','edited',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'require_prodat_scope_v1(public.ediel_messages)'):('44ab5972cdf41a0a9a0ccacf2524baad23fbc247ef06c4804053703706ab36b9','edited',['20270120602000']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'):('0de766f00fa58e59d2554d840fac84df8f72a97e9103a37de7813efe9169a8ef','edited',['20270120625002']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_prodat_planned_v1(text, text, jsonb, jsonb)'):('29efaae009f09bafdb84f112be7810b8579143f959f8754c26e62ce28716dede','edited',['20270120602000', '20270120625002']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'create_scope_v2(uuid, text, uuid, text, uuid, text, text, text, text, jsonb, jsonb)'):('77eff13c9cb7aee1df04e9ea333d118ed8357232bd22f747d3178ad73017862f','edited',['20270120602000']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'read_scope_v2(uuid, text, uuid, text, uuid, text, text)'):('81fb3f2738e3e2603be926ce5f6f1223268a6318b9cdb76e20d71b97c0eed20a','edited',['20270120602000']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'require_readonly_prodat_ledger_v2(public.ediel_messages)'):('3f6fa0a48bed722358302bcd9b62942ea837ed4e2c1f185c99e9b5b1a3166683','edited',['20270120602000']),
  ('gridex_ediel_header_negative_birth', 'FUNCTION', 'assert_ack_v1(public.ediel_messages, jsonb)'):('798f307d96b10b56fbc4cc12a091db4fa128d34f31a5673e79e53e14bdfb851d','edited',['20270120602000']),
  ('gridex_ediel_inbound_context', 'FUNCTION', 'derive_before_received_err_response_v1(public.ediel_messages, timestamp with time zone)'):('ad9c3d0789346a4d8497a103693b0b03f6156ed1eb60654f2dcbd464cb73628e','edited',['20270120602000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope(text)'):('dbb881cead1f456b26d5ad80489a1e7f19733a0732cdfc55758c59e41294faa7','edited',['20270120602000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'require_contrl_v1(public.ediel_messages)'):('fb0ec2da05a837ea47b823225ae5c190481d95302d1462e97a63da642b079a21','edited',['20270120628001']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'retained_source_v1(public.ediel_messages, boolean)'):('26559eed648cf1afb6cd9072cd51ac505ee487cb77277cd4486e97e6330f6b4e','edited',['20270120602000', '20270120628001']),
  ('gridex_received_sources', 'FUNCTION', 'committed_supply_receptions_v1(uuid, uuid)'):('f0bb3d6f7312f52ca9517680163bc0a62ed6eded395ef9dc5c81eb3a0dc16e9f','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'prodat_structural_response_v1(uuid, uuid, integer[])'):('8b5d5cc05246ec24f0e7546c775216af6192d296a15ce6e6c677c7652105e8e0','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'supply_period_source_basis_v1(uuid, uuid, timestamp with time zone, timestamp with time zone)'):('7ec4fb9642d7cb93086552cef78ac0afa3847a388596fbc396dff2e57ca9ef4f','edited',['20270120629001']),
  ('gridex_received_sources', 'FUNCTION', 'validate_prodat_responses_v1(text, jsonb, jsonb)'):('c6dc28de58f1db0a8f0c459c2c2397168cd148b4e9e2802b2dd4f7b2f0e1d9f3','edited',['20270120602000']),
  ('gridex_received_sources', 'FUNCTION', 'z02_readable_wire_v1(text)'):('5169d7a8b9a7774043c5ed1b9ddfe055e2155b366f2f70075c13e3dd1ef0b210','edited',['20270120602000']),
  ('public', 'FUNCTION', 'ediel_require_prodat_bilateral_positive_source_v1(uuid, uuid)'):('12a20cd98c87f16c2df03a09395dacc9fbd3489c7bbb4acd51f68c8dcace12fb','edited',['20270120602000']),
  ('public', 'FUNCTION', 'resolve_canonical_ediel_rule_pack(text, text, text, text, text, date)'):('eec6686a77debf64a19fc4f92af3c3405ef2d36af47715cf13c1a2e89c9eaed2','edited',['20270120596200']),
 }
 collection13_installed=[('gridex_bilateral_prodat', 'FUNCTION', 'unsent_start_h_v1(public.supplier_switch_requests, text)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'start_h_replacement_v1(public.supplier_switch_requests, text, uuid, text, uuid)'),
 ('gridex_utilts_binding', 'FUNCTION', 'prepared_reading_v1(text, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'wire_tokens_by_split_v1(text, text, text, text, text, integer, integer)'),
 ('gridex_received_sources', 'FUNCTION', 'wire_tokens_bounded_v1(text, integer)'),
 ('gridex_bilateral_prodat', 'FUNCTION', 'outbound_capability_v1(uuid, uuid, text, text)'),
 ('gridex_e66_intake', 'FUNCTION', 'request_upgrade_state_v1(uuid)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'answer_groups_v1(jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'bound_prodat_response_before_domain_effects_v1(public.ediel_messages, public.ediel_messages)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'object_names_v1(jsonb)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'objects_by_v1(jsonb, text)'),
 ('gridex_ediel_ack_replay', 'FUNCTION', 'positive_service_scope_projection_v2(uuid, text, uuid, text, jsonb)'),
 ('gridex_ediel_common_header', 'FUNCTION', 'capture_source()'),
 ('gridex_received_sources', 'FUNCTION', 'prodat_reason_allowed_v1(text, text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_subtypes_v1(text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'classify_utilts_missing_bgm_v1(text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'subtype_evidence_v1(jsonb, jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'prodat_installations_v1(jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'prodat_answer_obstacle_v1(text, jsonb, jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'prodat_open_installations_v1(uuid, uuid)'),
 ('gridex_received_sources', 'FUNCTION', 'record_prodat_answer_review_v1(uuid, uuid, boolean)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_reception_period_v1(text, timestamp with time zone, timestamp with time zone)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_reception_objects_v1(text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'create_v1(uuid, text, uuid, uuid, uuid, text, text)'),
 ('gridex_ediel_header_negative_birth', 'FUNCTION', 'first_subtype_group_v1(jsonb, jsonb)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'envelope_segments_v1(text, text, text)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_wire_from_segments_v1(jsonb, jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_wires_for_scopes_v1(text, jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'validate_prodat_application_v1(text, jsonb, jsonb, jsonb)'),
 ('gridex_received_sources', 'FUNCTION', 'committed_supply_effects_v1(uuid, uuid, integer[])'),
 ('gridex_received_sources', 'FUNCTION', 'open_object_selection_snapshot(uuid, text, timestamp with time zone)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_wire_v1(text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'prepare_readings_v1(text, boolean)'),
 ('gridex_utilts_binding', 'FUNCTION', 'readings_key_v1(text[])'),
 ('gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)'),
 ('gridex_utilts_binding', 'FUNCTION', 'prepare_message_v1(uuid, boolean, text)'),
 ('gridex_received_sources', 'FUNCTION', 'normal_switch_wire_v1(text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'wire_tokens_v1(text)'),
 ]
 collection13_acl=[('gridex_bilateral_prodat', 'ACL', 'FUNCTION unsent_start_h_v1(s public.supplier_switch_requests, env text)'),
 ('gridex_bilateral_prodat', 'ACL', 'FUNCTION start_h_replacement_v1(s public.supplier_switch_requests, env text, actor uuid, li text, intent_id uuid)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION prepared_reading_v1(p_reader text, p_content text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION wire_tokens_by_split_v1(p_body text, component_sep text, data_sep text, release_char text, terminator text, max_segments integer, max_lines integer)'),
 ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION answer_groups_v1(tokens jsonb)'),
 ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION object_names_v1(objects jsonb)'),
 ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION objects_by_v1(objects jsonb, field text)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION prodat_reason_allowed_v1(p_code text, p_reason text)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION classify_subtypes_v1(raw text)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION subtype_evidence_v1(e jsonb, classification jsonb)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION prodat_installations_v1(tokens jsonb)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION prodat_answer_obstacle_v1(code text, tokens jsonb, open_lines jsonb)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION prodat_open_installations_v1(p_company_id uuid, p_message_id uuid)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION record_prodat_answer_review_v1(p_company_id uuid, p_message_id uuid, p_create boolean)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION supply_reception_period_v1(p_reason text, p_document timestamp with time zone, p_start timestamp with time zone)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION supply_reception_objects_v1(p_raw text)'),
 ('gridex_ediel_header_negative_birth', 'ACL', 'FUNCTION first_subtype_group_v1(t jsonb, objects jsonb)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION envelope_segments_v1(p_body text, release_char text, terminator text)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION supply_wire_from_segments_v1(tokens jsonb, scope jsonb)'),
 ('gridex_received_sources', 'ACL', 'FUNCTION supply_wires_for_scopes_v1(raw text, objects jsonb)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION prepare_readings_v1(p_content text, p_supply boolean)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION readings_key_v1(VARIADIC p_parts text[])'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION remember_reading_v1(p_reader text, p_key text, p_reading jsonb)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION prepare_message_v1(p_message_id uuid, p_supply boolean, p_answer text)'),
 ]
 collection13_readers=['gridex_ediel_ack_guide.answer_groups_v1', 'gridex_ediel_ack_guide.object_names_v1', 'gridex_ediel_ack_guide.objects_by_v1', 'gridex_ediel_header_negative_birth.first_subtype_group_v1', 'gridex_ediel_technical_ack.envelope_segments_v1', 'gridex_received_sources.prodat_reason_allowed_v1', 'gridex_received_sources.supply_wire_from_segments_v1', 'gridex_received_sources.supply_wires_for_scopes_v1', 'gridex_utilts_binding.prepared_reading_v1', 'gridex_utilts_binding.readings_key_v1', 'gridex_utilts_binding.wire_tokens_by_split_v1']
 usage=('-', 'ACL', 'SCHEMA gridex_utilts_binding')
 before,after=current['expected'],latest['expected']
 # Two existing functions join because a new reader calls them. Their text is unchanged.
 collection13_joined=[('gridex_received_sources', 'FUNCTION', 'supply_reception_objects_v1(text)'),
 ('gridex_received_sources', 'FUNCTION', 'supply_reception_period_v1(text, timestamp with time zone, timestamp with time zone)'),
 ]
 added={*collection13_acl,*(key for key in collection13_pins if key not in current['selected'])}
 assert len(added)==48 and latest['selected']==current['selected']|added
 assert len(latest['selected'])==1145 and latest['relation_keys']==current['relation_keys']
 assert latest['reader_names']==current['reader_names']|set(collection13_readers) and not current['reader_names']&set(collection13_readers)
 assert {key for key in current['selected'] if before.get(key)!=after.get(key)}=={usage,*(key for key in collection13_pins if key in current['selected'])}
 assert latest['guard_catalog_sha256']=='fd9657f652b369aebcdea866356c1d08f97311f394f6b34e4158d055c847d14d'
 origins={path.split('/')[-1][:14]:pathlib.Path(path).read_bytes().decode() for path in ['supabase/migrations/20261227000000_ediel_supply_reception.sql', 'supabase/migrations/20270120596200_ediel_search_path.sql', 'supabase/migrations/20270120600200_ediel_z03h_unsent_replacement.sql', 'supabase/migrations/20270120601000_e66_unknown_point.sql', 'supabase/migrations/20270120602000_ediel_prodat_receive_every_subtype.sql', 'supabase/migrations/20270120618000_pre_stop_aperak_receipt.sql', 'supabase/migrations/20270120625002_prodat_reply_profile.sql', 'supabase/migrations/20270120628001_contrl_source_lookup.sql', 'supabase/migrations/20270120629001_history_need_recheck_receipt.sql']}
 for key,(digest,origin,migrations) in collection13_pins.items():
  text=after[key]
  assert latest['sha'](text)==digest and (before.get(key)==text)==(key in collection13_joined),key
  assert origin in ('literal','edited'),key
  for migration in migrations:
   if origin=='literal':assert body_text(text) in origins[migration],key
   else:assert key[2].split('(')[0] in origins[migration],key
  # No guard loses its fixed search path or changes between caller and definer rights.
  head=text.split(' AS $',1)[0]
  assert re.search(r"\bSET search_path TO ",head) or key in [ ],key
  if key in before:assert (' SECURITY DEFINER' in head)==(' SECURITY DEFINER' in before[key].split(' AS $',1)[0]),key
 # Nothing is opened to signed-in or anonymous callers or to the service role. The retention owner may call exactly two of them.
 for key in collection13_acl:
  assert after[key].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in after[key] and not re.search(r' TO (?:anon|authenticated|service_role|PUBLIC)\b',after[key]),key
 assert [key for key in collection13_acl if ' TO ' in after[key]]==[('gridex_utilts_binding', 'ACL', 'FUNCTION prepared_reading_v1(p_reader text, p_content text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION wire_tokens_by_split_v1(p_body text, component_sep text, data_sep text, release_char text, terminator text, max_segments integer, max_lines integer)'),
 ]
 assert all(after[key].endswith(' TO gridex_ediel_retention_owner;') for key in collection13_acl if ' TO ' in after[key])
 assert usage not in before and after[usage]=='GRANT USAGE ON SCHEMA gridex_utilts_binding TO gridex_ediel_retention_owner;'
 # The installation is the preceding one with the current bodies, and with the new ones after its last body.
 install=lambda state,key:state['expected'][key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
 position={install(current,key):key for key in before if key[1]=='FUNCTION'}
 planned=[]
 for statement in current['current_guard_replacements']():
  planned.append(install(latest,position[statement]) if statement in position else statement)
  if position.get(statement)==collection12_installed[-1]:planned+=[install(latest,key) for key in collection13_installed]
 planned+=[*[after[key] for key in collection13_acl],after[('gridex_utilts_binding','ACL','FUNCTION drop_prepared_reading_v1()')],after[usage]]
 assert latest['current_guard_replacements']()==planned and len(planned)==len(current['current_guard_replacements']())+38+24+2
 for key in collection13_installed:
  latest['function_keys'].remove(key)
  try:latest['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified guard admitted',key))
  latest['function_keys'].add(key)
if with_collection14:
 # literal: the text of the migration. edited: that migration builds it from an earlier body.
 collection14_pins={
  ('gridex_contract_archive', 'FUNCTION', 'imported_pdf_record_v1(jsonb)'):('47f39cdacdf3908ff1a688bca475d9fad4f4aac7515c69cdad664c6b578cd809','literal',['20270120633001']),
  ('gridex_utilts_issuer', 'FUNCTION', 'read_before_registry_v1(uuid, uuid)'):('6146e9b0c3c2caed7d23fa7404be758f6edce90749d55f4ea22802f3575d9017','literal',['20261001015127']),
  ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid)'):('e8925f4b594404f2333a5259f6e56361dc5fdb74dc5dea60de855bd1ce20a4f2','literal',['20270120638001']),
  ('gridex_bilateral_prodat', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('f6d31d810b5b4cac8a45a6bf0ea61ebd4c48a69a0d3eb0c4e06e4a92bbb933c7','edited',['20270120640001']),
  ('gridex_contract_source_intake', 'FUNCTION', 'scope_v1(uuid, uuid, text, text)'):('4700d1f31b19cfa28fd733524e0cdde926f583584afac60ba9b74f7f3e0c1145','edited',['20270120633001']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'create_scope_v2(uuid, text, uuid, text, uuid, text, text, text, text, jsonb, jsonb)'):('60047497b7198c470b3f03b0969f3ae612bbccb320061d52421bf2abaecb9e82','edited',['20270120637001']),
  ('gridex_regulated_supply', 'FUNCTION', 'scope_v1(uuid, jsonb)'):('2ad723e396982551406bb1fd22cf72966fc9559cf787f6bbf58e8b19a58ba1d5','edited',['20270120640001']),
 }
 collection14_installed=[('gridex_contract_archive', 'FUNCTION', 'imported_pdf_record_v1(jsonb)'),
 ('gridex_utilts_issuer', 'FUNCTION', 'read_before_registry_v1(uuid, uuid)'),
 ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid)'),
 ]
 collection14_acl=[('gridex_contract_archive', 'ACL', 'FUNCTION imported_pdf_record_v1(r jsonb)'),
 ('gridex_utilts_issuer', 'ACL', 'FUNCTION read_before_registry_v1(p_company uuid, p_source uuid)'),
 ]
 collection14_readers=['gridex_contract_archive.imported_pdf_record_v1']
 usage=('-', 'ACL', 'SCHEMA gridex_contract_archive');archive=('-', 'SCHEMA', 'gridex_contract_archive')
 before,after=latest['expected'],newest['expected']
 added={*collection14_acl,usage,archive,*(key for key in collection14_pins if key not in latest['selected'])}
 assert len(added)==6 and newest['selected']==latest['selected']|added and not added&set(before)
 assert len(newest['selected'])==1151 and newest['relation_keys']==latest['relation_keys']
 assert newest['reader_names']==latest['reader_names']|set(collection14_readers) and not latest['reader_names']&set(collection14_readers)
 assert {key for key in latest['selected'] if before.get(key)!=after.get(key)}=={key for key in collection14_pins if key in latest['selected']}
 assert newest['guard_catalog_sha256']=='3a6f43b1ff9dc01bdceea89144c6ddae392a84a00108fef7021ea256ad9b9d8d'
 origins={path.split('/')[-1][:14]:pathlib.Path(path).read_bytes().decode() for path in ['supabase/migrations/20261001015127_ediel_utilts_foreign_issuer_observed_identity_authority.sql', 'supabase/migrations/20270120633001_imported_contract_pdf_archive.sql', 'supabase/migrations/20270120637001_ack_shared_grid_owner.sql', 'supabase/migrations/20270120638001_utilts_received_sender_history.sql', 'supabase/migrations/20270120640001_shared_grid_owner_scope.sql']}
 for key,(digest,origin,migrations) in collection14_pins.items():
  text=after[key]
  assert newest['sha'](text)==digest and before.get(key)!=text,key
  assert origin in ('literal','edited'),key
  for migration in migrations:
   if origin=='literal':assert body_text(text) in origins[migration],key
   else:assert key[2].split('(')[0] in origins[migration],key
  # No guard loses its fixed search path or changes between caller and definer rights.
  head=text.split(' AS $',1)[0]
  assert re.search(r"\bSET search_path TO ",head),key
  if key in before:assert (' SECURITY DEFINER' in head)==(' SECURITY DEFINER' in before[key].split(' AS $',1)[0]),key
 # The body which read_v1 had before keeps every one of its checks: only the name differs.
 kept=after[('gridex_utilts_issuer','FUNCTION','read_before_registry_v1(uuid, uuid)')]
 assert kept.replace('.read_before_registry_v1(','.read_v1(',1)==before[('gridex_utilts_issuer','FUNCTION','read_v1(uuid, uuid)')]
 # Nothing is opened to signed-in or anonymous callers or to the service role. The retention owner may call exactly one of them.
 for key in collection14_acl:
  assert after[key].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in after[key] and not re.search(r' TO (?:anon|authenticated|service_role|PUBLIC)\b',after[key]),key
 assert [key for key in collection14_acl if ' TO ' in after[key]]==[('gridex_contract_archive', 'ACL', 'FUNCTION imported_pdf_record_v1(r jsonb)'),
 ]
 assert all(after[key].endswith(' TO gridex_ediel_retention_owner;') for key in collection14_acl if ' TO ' in after[key])
 assert after[usage]=='GRANT USAGE ON SCHEMA gridex_contract_archive TO gridex_ediel_retention_owner;'
 # The installation is the preceding one with the current bodies, and with the new ones after its last body.
 install=lambda state,key:state['expected'][key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
 position={install(latest,key):key for key in before if key[1]=='FUNCTION'}
 planned=[]
 for statement in latest['current_guard_replacements']():
  planned.append(install(newest,position[statement]) if statement in position else statement)
  if position.get(statement)==collection13_installed[-1]:planned+=[install(newest,key) for key in collection14_installed]
 planned+=[*[after[key] for key in collection14_acl],after[usage]]
 assert newest['current_guard_replacements']()==planned and len(planned)==len(latest['current_guard_replacements']())+3+2+1
 for key in collection14_installed:
  newest['function_keys'].remove(key)
  try:newest['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified guard admitted',key))
  newest['function_keys'].add(key)
if with_collection15:
 # literal: the text of the migration. edited: that migration builds it from an earlier body.
 collection15_pins={
  ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text, boolean)'):('6da00a17ad524fe0594e26f27a231090f91e16830b5839f1a1b58675fdf9ab47','edited',['20270120663101', '20270120673101', '20270120678001']),
  ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text, uuid)'):('6b59bb639913f108ab2d1b25e6064077bc9bf60476614496ac7c060f772113d2','edited',['20270120647001', '20270120663101', '20270120678001']),
  ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text)'):('3a30784f46f6f86905f19f5e8e0a8719b1485bdba39f1cecd331df7c66cd5be6','literal',['20270120663101']),
  ('gridex_ediel_transport', 'FUNCTION', 'confirmed_missing_at_v1(uuid, uuid)'):('d8d76154f7014c18a0a8ba176fa68a60f345022ec962c27d5d17406691c335e4','literal',['20270120665001']),
  ('gridex_ediel_transport', 'FUNCTION', 'current_receipts_v1(uuid, uuid, jsonb)'):('3e6b86e62650a1dfb23c803b649362aef659aea205f5145597e012f013628628','literal',['20270120665001']),
  ('gridex_ediel_transport', 'FUNCTION', 'accepted_source_projection_current_v1(public.ediel_messages)'):('b0ca4de02b998a63ef400dfa6507c0a5b9fb6342cde86ae19c4b59eb9c9d13ce','edited',['20270120665001', '20270120675001']),
  ('gridex_business_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, uuid)'):('06c31e6b264f5f3977dda8f417e8ff3fc594d5b80deb9f895261df2fb1bc746f','literal',['20270120665001']),
  ('gridex_business_expectations', 'FUNCTION', 'mutate_v1(jsonb)'):('3858e9d1cad227e62907b1ebdba745ab890efe76ab176e98e20ab6c87a41ccb2','edited',['20270120665001']),
  ('gridex_e66_intake', 'FUNCTION', 'decided_rejection_facet_v1(public.ediel_messages, jsonb)'):('318b5d0f2d87854749450d1a3802d74b44590c97bb7f435a842cc070ff9c980f','literal',['20270120654101']),
  ('gridex_e66_intake', 'FUNCTION', 'is_historical_completion_v1(uuid)'):('f53b74dc055b33d2121eba23518708b94b3c01d4be05ddd1a978002be0f1a9da','literal',['20270120653101']),
  ('gridex_e66_intake', 'FUNCTION', 'point_request_v1(uuid)'):('87196a95e1b00e483a1fef9cc03ede811e64aa24a779125abf98e1e14da76413','literal',['20270120652001']),
  ('gridex_utilts_binding', 'FUNCTION', 'application_normalized_hash_v1(public.normalized_metering_values)'):('c3846d0f470b4640621f35688320cc0eeaeb3aad2b432d5f6751ca8b1032b763','edited',['20270120653201', '20270120672001', '20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'application_value_hash_v1(public.metering_values)'):('f88a220fe2fe853f99849a9d1d06df69112ff4fd9ecc6cec85325331d9322df1','edited',['20270120646001', '20270120652001', '20270120653001', '20270120653201', '20270120672001', '20270120678001']),
  ('gridex_e66_metering_stage', 'FUNCTION', 'current_application_of_v1(uuid, text, uuid, text, integer, uuid, text, bytea)'):('fe6c4db22ba735ef8c5515d1c0d48495a454196f33a8b9b9bb144edadfbc6e65','edited',['20270120678001']),
  ('gridex_e66_intake', 'FUNCTION', 'point_delivery_stored_v1(uuid, text, uuid, text, text, text)'):('e9f31aa524f0e9e87f24e33bbaeb5f00c9032be018ac939c0e0f8f2f5ab252c2','edited',['20270120646001', '20270120652001', '20270120654101', '20270120678001']),
  ('gridex_e66_intake', 'FUNCTION', 'received_before_use_v1(uuid, text, uuid, text, text, text)'):('9cd1fd832e708fc1d7b7427dfb35cbb5c1fc0ec9cc91b74c7674d8772d2cd691','literal',['20270120654101']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'original_parties_v1(text)'):('d50b7d171388f1beebfe8ecf2982949d3dec505ff970f8b6fd5904d3e7ed9cb2','literal',['20270120678001']),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_business_binding_v1(uuid, text, uuid, uuid, text)'):('ec969af15d2976172249ce050b09c2522efddade918646035e02893063082f5b','literal',['20270120663101']),
  ('gridex_utilts_binding', 'FUNCTION', 'source_hash_v1(uuid, text)'):('081623d407c7c11bd8196f9b87a840c93076919a3a122b6573f1f6b661a998c1','literal',['20270120673101']),
  ('gridex_ediel_source_rules', 'FUNCTION', 'require_v1(uuid, uuid)'):('e33c4dde22db0b00cf8a42a8ce04d074dc083ee45c051d211e5fa931bd4e3c89','edited',['20270120646001', '20270120652001', '20270120654001', '20270120673101', '20270120678001']),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'check_business_original_v1(uuid, text, uuid, uuid, text, uuid, text, boolean)'):('4b172feff60b286963536c6bdec9da32fa687e9ae98af2d953457ea4dae543a0','edited',['20270120678001']),
  ('gridex_ediel_outbound_owner', 'FUNCTION', 'require_utilts_err_source_v1(public.ediel_messages, boolean)'):('1400b1021f62efa86a70486a14686d061e1b290ebe38330d36b7e9c569075ba3','edited',['20270120654101']),
  ('gridex_ediel_readiness', 'FUNCTION', 'attestable_identity_v1(uuid, text, text)'):('bbc263d1f85189c7956c9110f960527779e74ac5fb1bf85d6df94b41c63e59ed','literal',['20270120655001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'has_production_role_v1(uuid, text)'):('1b46745fac402c8766cb58527edc2ffe229ffb15fca8b4e8608c6fd7b5c55d2b','literal',['20270120655001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'attestation_state_v1(uuid, text, text)'):('3e30a884394cb33d54d9def17dabe52d234d208784cfcf612f12a8cb33725ab2','literal',['20270120655001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'platform_proof_v1(text)'):('164e22b5bc1b9e007c2453625065ec1282cf9f5b7a0398dd227661d86f767baf','literal',['20270120655001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'portal_evidence_status_v1(uuid, text, text, jsonb)'):('da78c7e48bc7ed4cb2ea87701358ac8b35b8a50dc0dd20c9d0dfad9c8b4fd8c9','edited',['20270120655001']),
  ('public', 'FUNCTION', 'gridex_ediel_smode_case_points_v1(uuid, uuid)'):('126b4e7293ec3d5904b9269751d25f3e9da0dc98d681fbe666ba47e58b84e5f0','literal',['20261223700200']),
  ('public', 'FUNCTION', 'gridex_ediel_smode_effective_v1(timestamp with time zone)'):('4e6e42e8cd5bacbadb52fb4cd2508f1e63947067204d4540ed4e9adfbe93d5ed','literal',['20261222100000']),
  ('public', 'FUNCTION', 'gridex_ediel_smode_minute_v1(text)'):('171992f5a8d960d10d5173ce6b949e587423b7a69f35730577280f8f38242664','literal',['20261222100000']),
  ('public', 'FUNCTION', 'gridex_ediel_smode_now_v1()'):('298806baf2039330b4256e01d4133ebbde47e27c69245aa5a92a3e3a929fe437','literal',['20261222100000']),
  ('gridex_ediel_services', 'FUNCTION', 'sharing_value_scope_v1(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone)'):('dd75940d784afbf5bfb739bc9a17ce1822cd5d7fe86b9f22c418ad1a69e33f45','literal',['20270120659201']),
  ('gridex_ediel_services', 'FUNCTION', 'sharing_grant_set_v1(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'):('670935997a12c9632ee069b40a0bf4f01e5019801571658b4e4438068a339b18','literal',['20270120659201']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'answering_mailbox_v1(uuid, uuid, text, text, text)'):('ea7284266399d12eeb0f1082cf17d1772930e7b49928b3881b7debb551277e47','literal',['20270120677001']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'contrl_route_without_reference_v1(public.ediel_route_profiles, text, text)'):('a8348f906707a4fa58474b33d4e850a42680955e24ea9a2a36f9afffed5042c8','literal',['20270120647001']),
  ('gridex_ediel_transport', 'FUNCTION', 'resend_pending_v1(uuid, uuid)'):('a0d32dad93863b4bd67d342b4c9e4d9ae69bca8f480328e0e5d60cd5ade0c3a6','literal',['20270120665001']),
  ('gridex_method_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings)'):('95e5aa0de9fa7bcc52d47687b2b283e79e07125f08b72f4967de08752751c2a0','literal',['20270120675001']),
  ('gridex_method_expectations', 'FUNCTION', 'reconcile_v1(uuid, uuid)'):('a5a8d5acba19aeb46b4a531c400db945af75dc421a403b883f451e47f3ff9751','edited',['20270120675001']),
  ('gridex_method_expectations', 'FUNCTION', 'mutate_before_requested_method_original_v1(jsonb)'):('2a92582b602f118cd0489f2129bf3d21c473536a8f28164d180a030942eca0ea','edited',['20270120665001', '20270120675001']),
  ('gridex_unattributed_intake', 'FUNCTION', 'repeats_file_v1(jsonb, text)'):('8e5548924f0486284fb4b5d7c0deb4a2902a12499ff863a57338f9452d84492a','literal',['20270120654001']),
  ('gridex_utilts_binding', 'FUNCTION', 'reader_version_v1()'):('e4120fd71d129cf1bbe4d024c661c286c43e8665ce1ad36654111b6cead3a84d','literal',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'kept_version_v1()'):('8eafe9037e1b31acc40e512cc014b7b7d3707c4f8dcb22664aa84e6c71ef2455','literal',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'use_kept_reading_v1(text, bytea)'):('0ad5620a58953555a20faca9657cb81c1f6147cda7e6146d57aebeb30c1454ff','literal',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'kept_reading_v1(text, text)'):('8c9df3cec3fb804af06b6f9a300b84b99a62ffec534163ebe37bfeefe6d60fe4','literal',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'series_of_v1(text, text, text)'):('1c8e67c1c992004fd1fd2650f203ba6e7886b92a4a6d9452b30574254a0ee60c','edited',['20270120673101', '20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'validate_contract_v1(jsonb)'):('c4ba92fff4bd48198eeb12d8750e01fc85b29b58f8f861dcfb96e0b9bca2176e','edited',['20270120663101', '20270120673101', '20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'require_positive_storage_authority_v1(uuid, text, uuid, text, uuid, text)'):('5288c0767984bc18dcb453cd4a419ffabe336297ee390c43b6f6f1c65e665e69','edited',['20270120646001', '20270120652001', '20270120653001', '20270120654001', '20270120654101', '20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'series_tokens_v1(jsonb, text)'):('7f481b1926c9c7f28ee914645b3eabccb9ebd476a36af8bc2380a54279c0f737','literal',['20270120673101']),
  ('gridex_utilts_binding', 'FUNCTION', 'supported_point_v1(jsonb, text)'):('d85634ae7b5d6803383367e2764e3d44fa26e3915e664b1ef4bc7f72f42ecb46','edited',['20270120663101', '20270120673101']),
  ('gridex_utilts_binding', 'FUNCTION', 'validate_contract_base_v1(jsonb)'):('0f50ef031769bc06254ef29a16c4a0c7c657f1e16befb63d186c14a3279eb7ec','edited',['20270120678001']),
  ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid, text)'):('0255fd5f97d5ddf9f338be3b0fa8a9ba964f7f03c9456b4ba1262bad0b35a333','edited',['20270120673101']),
  ('gridex_utilts_issuer', 'FUNCTION', 'require_first_effect_v1(uuid, uuid, text, text, jsonb)'):('1d2ee1eadc93a14825cc5d1906e66ccf105e3fd8c9f79652f769077a21da7e2a','edited',['20270120673101']),
  ('public', 'FUNCTION', 'gridex_ediel_accepted_transport_projection_v1(uuid, text, uuid, uuid)'):('aea3872b0332a54a152ea42fb8b001cb20c52051e003a9d7a72cbf1b94d09173','edited',['20270120665001']),
  ('gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'):('bd68ae4a6d60762027cc0f105f6c136553ae1aaf2bc270813e9056e8dc1cff8c','edited',['20270120641001']),
  ('gridex_e66_intake', 'FUNCTION', 'request_upgrade_state_v1(uuid)'):('f6ff5e0644d03aee10e7212493159b8fdb795bacd4707bd346ff08c2f9e3f558','edited',['20270120646001', '20270120652001', '20270120653001', '20270120653101', '20270120654101', '20270120663001', '20270120672001']),
  ('gridex_ediel_ack_guide', 'FUNCTION', 'validate_before_registered_responses_v1(text, text, jsonb)'):('7e453cd31d4f65c68194879518cb270b2c038e83a4723d09e3b16829980acaba','edited',['20270120678001']),
  ('gridex_ediel_ack_replay', 'FUNCTION', 'current_service_grant_set_v2(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'):('1038318108464680ead29fb27d8e4696bb131fda9fd08dbfdd8651f969da74ae','edited',['20270120659201']),
  ('gridex_ediel_duplicate_responses', 'FUNCTION', 'read_business_original_v1(uuid, text, uuid, uuid, text, uuid, text)'):('7a90d9e72b4ef16a08ff41f07e3d28187f5b0ad186d7046b8786341ce15ddce6','literal',['20270120678001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'approved_actor_tests_v1(uuid)'):('ff0e37233f8992b1b7a8de348f2a9e2bd3a3d28debb781d2726e167f9db17ef1','literal',['20270120655001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'new_business_status_v1(uuid, text, text, jsonb)'):('90f2d4e929c730f379ce805b402ad04069556c8206af26e32fa406d1543e8927','literal',['20270120655001']),
  ('gridex_ediel_readiness', 'FUNCTION', 'production_evidence_v1(uuid, boolean)'):('fa3b78f9baba69f7af938a57cc7ba24c3202e31be75f5f9ca32a200c6169f8e7','edited',['20270120655001']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'file_mail_v1(uuid)'):('702ca6f68f29039e6924b7b7b40599a128b8613f1aa05069b303f0b2c7a44f52','literal',['20270103110000']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'retained_source_v1(public.ediel_messages, boolean)'):('0698e956331405424c3f6fd3dc8f71c370d0428fb4a411ef404edfdcf3af0be8','edited',['20270120647001', '20270120663101', '20270120678001']),
  ('gridex_ediel_technical_ack', 'FUNCTION', 'select_configured_reply_route_v2(uuid, jsonb, text, text, text, integer)'):('3eebd3204d1a6c8d87ba97c3c3514b7fe23c3108af009b991dc6138678a2db81','edited',['20270120647001', '20270120677001']),
  ('gridex_unattributed_intake', 'FUNCTION', 'selection_v1(public.inbound_ediel_parse_results)'):('c4897424c06475b535428a4772d8f0b4728282f79822460a808063d1efce4bc1','literal',['20270120654051']),
  ('gridex_utilts_binding', 'FUNCTION', 'prepare_readings_v1(text, boolean)'):('5310cc6267cd0e4e92a0045475f5159a8b5059a7f8251f0bfb92d50ce876c6f1','edited',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'prepared_reading_v1(text, text)'):('000240dea5b90f180e891b9d72de8f7000d03a399ca66c6bbb8687b8915ebc47','literal',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'readings_key_v1(text[])'):('13fa8320ee26bf3cf8d27c04c3aeee40c0b42f157a239b2dd7e1a51061d49c3a','literal',['20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)'):('5b73397d49cc1ea9e71b141d385d4dafb48e280f59474d394e1c70cf683778b8','literal',['20270120602000']),
  ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text)'):('24dc9d06d30e10d81b39a8f3f27b890dd444969da9593970f8cf6581459cbbc7','literal',['20270120673101']),
  ('gridex_utilts_binding', 'FUNCTION', 'stored_contract_v1(uuid, uuid, text)'):('cc17dedbfa1cf1933b4053c8578937ce737fc3be2f1e91fe07f4b314445334ec','edited',['20270120646001', '20270120653001', '20270120673101', '20270120678001']),
  ('gridex_utilts_binding', 'FUNCTION', 'validate_decimal_source_v2(jsonb, jsonb, text)'):('412e1d8e43e1d058bf73cbb89f236b25d0b7a4a1e8dd69208fd8fc7a95ca2fe0','edited',['20270120663101', '20270120673101']),
  ('gridex_utilts_issuer', 'FUNCTION', 'read_before_registry_v1(uuid, uuid)'):('092c35688dbfd0be4413a2e8dc7dd85ea0bf0d2e55e756b781fafdaf6ac3a77c','edited',['20270120673101']),
 }
 collection15_installed=[('gridex_utilts_binding', 'FUNCTION', 'stored_contract_tokens_v1(uuid, uuid, text, boolean)'),
 ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text, uuid)'),
 ('gridex_ack_authority', 'FUNCTION', 'read_outbound_originals_v1(uuid, text)'),
 ('gridex_ediel_transport', 'FUNCTION', 'confirmed_missing_at_v1(uuid, uuid)'),
 ('gridex_ediel_transport', 'FUNCTION', 'current_receipts_v1(uuid, uuid, jsonb)'),
 ('gridex_ediel_transport', 'FUNCTION', 'accepted_source_projection_current_v1(public.ediel_messages)'),
 ('gridex_business_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, uuid)'),
 ('gridex_business_expectations', 'FUNCTION', 'mutate_v1(jsonb)'),
 ('gridex_e66_intake', 'FUNCTION', 'decided_rejection_facet_v1(public.ediel_messages, jsonb)'),
 ('gridex_e66_intake', 'FUNCTION', 'is_historical_completion_v1(uuid)'),
 ('gridex_e66_intake', 'FUNCTION', 'point_request_v1(uuid)'),
 ('gridex_utilts_binding', 'FUNCTION', 'application_normalized_hash_v1(public.normalized_metering_values)'),
 ('gridex_utilts_binding', 'FUNCTION', 'application_value_hash_v1(public.metering_values)'),
 ('gridex_e66_metering_stage', 'FUNCTION', 'current_application_of_v1(uuid, text, uuid, text, integer, uuid, text, bytea)'),
 ('gridex_e66_intake', 'FUNCTION', 'point_delivery_stored_v1(uuid, text, uuid, text, text, text)'),
 ('gridex_e66_intake', 'FUNCTION', 'received_before_use_v1(uuid, text, uuid, text, text, text)'),
 ('gridex_ediel_ack_guide', 'FUNCTION', 'original_parties_v1(text)'),
 ('gridex_ediel_duplicate_responses', 'FUNCTION', 'require_business_binding_v1(uuid, text, uuid, uuid, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'source_hash_v1(uuid, text)'),
 ('gridex_ediel_source_rules', 'FUNCTION', 'require_v1(uuid, uuid)'),
 ('gridex_ediel_duplicate_responses', 'FUNCTION', 'check_business_original_v1(uuid, text, uuid, uuid, text, uuid, text, boolean)'),
 ('gridex_ediel_outbound_owner', 'FUNCTION', 'require_utilts_err_source_v1(public.ediel_messages, boolean)'),
 ('gridex_ediel_readiness', 'FUNCTION', 'attestable_identity_v1(uuid, text, text)'),
 ('gridex_ediel_readiness', 'FUNCTION', 'has_production_role_v1(uuid, text)'),
 ('gridex_ediel_readiness', 'FUNCTION', 'attestation_state_v1(uuid, text, text)'),
 ('gridex_ediel_readiness', 'FUNCTION', 'platform_proof_v1(text)'),
 ('gridex_ediel_readiness', 'FUNCTION', 'portal_evidence_status_v1(uuid, text, text, jsonb)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_case_points_v1(uuid, uuid)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_effective_v1(timestamp with time zone)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_minute_v1(text)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_now_v1()'),
 ('gridex_ediel_services', 'FUNCTION', 'sharing_value_scope_v1(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone)'),
 ('gridex_ediel_services', 'FUNCTION', 'sharing_grant_set_v1(uuid, text, jsonb, text, text, text, timestamp with time zone, timestamp with time zone, jsonb, uuid[])'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'answering_mailbox_v1(uuid, uuid, text, text, text)'),
 ('gridex_ediel_technical_ack', 'FUNCTION', 'contrl_route_without_reference_v1(public.ediel_route_profiles, text, text)'),
 ('gridex_ediel_transport', 'FUNCTION', 'resend_pending_v1(uuid, uuid)'),
 ('gridex_method_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings)'),
 ('gridex_method_expectations', 'FUNCTION', 'reconcile_v1(uuid, uuid)'),
 ('gridex_method_expectations', 'FUNCTION', 'mutate_before_requested_method_original_v1(jsonb)'),
 ('gridex_unattributed_intake', 'FUNCTION', 'repeats_file_v1(jsonb, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'reader_version_v1()'),
 ('gridex_utilts_binding', 'FUNCTION', 'kept_version_v1()'),
 ('gridex_utilts_binding', 'FUNCTION', 'use_kept_reading_v1(text, bytea)'),
 ('gridex_utilts_binding', 'FUNCTION', 'kept_reading_v1(text, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'series_of_v1(text, text, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'validate_contract_v1(jsonb)'),
 ('gridex_utilts_binding', 'FUNCTION', 'require_positive_storage_authority_v1(uuid, text, uuid, text, uuid, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'series_tokens_v1(jsonb, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'supported_point_v1(jsonb, text)'),
 ('gridex_utilts_binding', 'FUNCTION', 'validate_contract_base_v1(jsonb)'),
 ('gridex_utilts_issuer', 'FUNCTION', 'read_v1(uuid, uuid, text)'),
 ('gridex_utilts_issuer', 'FUNCTION', 'require_first_effect_v1(uuid, uuid, text, text, jsonb)'),
 ('public', 'FUNCTION', 'gridex_ediel_accepted_transport_projection_v1(uuid, text, uuid, uuid)'),
 ]
 # These belong to the writer closure only.
 collection15_writer_only=[('gridex_business_expectations', 'FUNCTION', 'mutate_v1(jsonb)'),
 ('gridex_business_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, uuid)'),
 ('gridex_ediel_transport', 'FUNCTION', 'resend_pending_v1(uuid, uuid)'),
 ('gridex_method_expectations', 'FUNCTION', 'mutate_before_requested_method_original_v1(jsonb)'),
 ('gridex_method_expectations', 'FUNCTION', 'reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings)'),
 ('gridex_method_expectations', 'FUNCTION', 'reconcile_v1(uuid, uuid)'),
 ('public', 'FUNCTION', 'gridex_ediel_accepted_transport_projection_v1(uuid, text, uuid, uuid)'),
 ]
 # These come into the scope with the text which they already had.
 collection15_joined=[('public', 'FUNCTION', 'gridex_ediel_smode_case_points_v1(uuid, uuid)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_effective_v1(timestamp with time zone)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_minute_v1(text)'),
 ('public', 'FUNCTION', 'gridex_ediel_smode_now_v1()'),
 ]
 # Both functions were already installed as guards. They now also belong to the writer catalog.
 collection15_carried=[('gridex_ediel_technical_ack', 'FUNCTION', 'file_mail_v1(uuid)'),
 ('gridex_utilts_binding', 'FUNCTION', 'remember_reading_v1(text, text, jsonb)'),
 ]
 assert set(collection15_carried)<=newest['selected'] and all(before_item in collection15_pins for before_item in collection15_carried)
 collection15_acl=[('gridex_ack_authority', 'ACL', 'FUNCTION read_outbound_originals_v1(p_source uuid, p_family text, p_ack uuid)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION decided_rejection_facet_v1(p_source public.ediel_messages, p_wire jsonb)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION point_delivery_stored_v1(p_company uuid, p_environment text, p_source uuid, p_ide text, p_hash text, p_contract_hash text)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION point_request_v1(p_source uuid)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION received_before_use_v1(p_company uuid, p_environment text, p_source uuid, p_transaction text, p_hash text, p_contract_hash text)'),
 ('gridex_e66_metering_stage', 'ACL', 'FUNCTION current_application_of_v1(p_company uuid, p_environment text, p_source uuid, p_transaction text, p_ordinal integer, p_metering_id uuid, p_line_reference text, p_contract_hash bytea)'),
 ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION original_parties_v1(p_raw text)'),
 ('gridex_ediel_duplicate_responses', 'ACL', 'FUNCTION check_business_original_v1(c uuid, env text, source_id uuid, actor uuid, family text, ack_id uuid, phase text, with_source boolean)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION attestable_identity_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION attestation_state_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION has_production_role_v1(p_company_id uuid, p_actor_role text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION platform_proof_v1(p_evidence_type text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_evidence_status_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_message jsonb)'),
 ('gridex_ediel_services', 'ACL', 'FUNCTION sharing_grant_set_v1(p_company_id uuid, p_environment text, p_context jsonb, p_sender text, p_point text, p_product text, p_start timestamp with time zone, p_end timestamp with time zone, p_contract jsonb, p_captured uuid[])'),
 ('gridex_ediel_services', 'ACL', 'FUNCTION sharing_value_scope_v1(p_company_id uuid, p_environment text, p_sender text, p_receiver text, p_point text, p_product text, p_start timestamp with time zone, p_end timestamp with time zone)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION answering_mailbox_v1(p_mail uuid, p_company uuid, p_environment text, p_original_address text, p_current_address text)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION contrl_route_without_reference_v1(p public.ediel_route_profiles, p_application text, p_source_family text)'),
 ('gridex_ediel_transport', 'ACL', 'FUNCTION confirmed_missing_at_v1(p_company_id uuid, p_message_id uuid)'),
 ('gridex_ediel_transport', 'ACL', 'FUNCTION current_receipts_v1(p_company_id uuid, p_message_id uuid, p_receipts jsonb)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION repeats_file_v1(p_match_payload jsonb, p_raw_payload text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION application_normalized_hash_v1(n public.normalized_metering_values)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION application_value_hash_v1(m public.metering_values)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION kept_reading_v1(p_reader text, p_key text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION kept_version_v1()'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION reader_version_v1()'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION series_of_v1(p_raw text, p_raw_hash text, p_transaction text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION series_tokens_v1(p_tokens jsonb, p_transaction text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION source_hash_v1(p_source uuid, p_raw text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, p_with_tokens boolean, OUT checked_contract jsonb, OUT checked_tokens jsonb)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION use_kept_reading_v1(p_reader text, p_hash bytea)'),
 ('gridex_utilts_issuer', 'ACL', 'FUNCTION read_v1(p_company uuid, p_source uuid, p_transaction text)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_case_points_v1(p_company_id uuid, p_case_id uuid)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_effective_v1(p_at timestamp with time zone)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_minute_v1(p_value text)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_now_v1()'),
 ]
 collection15_installed_acl=[('gridex_ediel_readiness', 'ACL', 'FUNCTION keep_attestation_v1()'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, p_with_tokens boolean, OUT checked_contract jsonb, OUT checked_tokens jsonb)'),
 ('gridex_ack_authority', 'ACL', 'FUNCTION read_outbound_originals_v1(p_source uuid, p_family text, p_ack uuid)'),
 ('gridex_ediel_transport', 'ACL', 'FUNCTION confirmed_missing_at_v1(p_company_id uuid, p_message_id uuid)'),
 ('gridex_ediel_transport', 'ACL', 'FUNCTION current_receipts_v1(p_company_id uuid, p_message_id uuid, p_receipts jsonb)'),
 ('gridex_business_expectations', 'ACL', 'FUNCTION reanchor_after_resend_v1(p_message public.ediel_messages, p_expectation_id uuid)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION decided_rejection_facet_v1(p_source public.ediel_messages, p_wire jsonb)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION point_request_v1(p_source uuid)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION application_normalized_hash_v1(n public.normalized_metering_values)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION application_value_hash_v1(m public.metering_values)'),
 ('gridex_e66_metering_stage', 'ACL', 'FUNCTION current_application_of_v1(p_company uuid, p_environment text, p_source uuid, p_transaction text, p_ordinal integer, p_metering_id uuid, p_line_reference text, p_contract_hash bytea)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION point_delivery_stored_v1(p_company uuid, p_environment text, p_source uuid, p_ide text, p_hash text, p_contract_hash text)'),
 ('gridex_e66_intake', 'ACL', 'FUNCTION received_before_use_v1(p_company uuid, p_environment text, p_source uuid, p_transaction text, p_hash text, p_contract_hash text)'),
 ('gridex_ediel_ack_guide', 'ACL', 'FUNCTION original_parties_v1(p_raw text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION source_hash_v1(p_source uuid, p_raw text)'),
 ('gridex_ediel_duplicate_responses', 'ACL', 'FUNCTION check_business_original_v1(c uuid, env text, source_id uuid, actor uuid, family text, ack_id uuid, phase text, with_source boolean)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION attestable_identity_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION has_production_role_v1(p_company_id uuid, p_actor_role text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION attestation_state_v1(p_company_id uuid, p_actor_role text, p_message_family text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION platform_proof_v1(p_evidence_type text)'),
 ('gridex_ediel_readiness', 'ACL', 'FUNCTION portal_evidence_status_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_message jsonb)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_case_points_v1(p_company_id uuid, p_case_id uuid)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_effective_v1(p_at timestamp with time zone)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_minute_v1(p_value text)'),
 ('public', 'ACL', 'FUNCTION gridex_ediel_smode_now_v1()'),
 ('gridex_ediel_services', 'ACL', 'FUNCTION sharing_value_scope_v1(p_company_id uuid, p_environment text, p_sender text, p_receiver text, p_point text, p_product text, p_start timestamp with time zone, p_end timestamp with time zone)'),
 ('gridex_ediel_services', 'ACL', 'FUNCTION sharing_grant_set_v1(p_company_id uuid, p_environment text, p_context jsonb, p_sender text, p_point text, p_product text, p_start timestamp with time zone, p_end timestamp with time zone, p_contract jsonb, p_captured uuid[])'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION answering_mailbox_v1(p_mail uuid, p_company uuid, p_environment text, p_original_address text, p_current_address text)'),
 ('gridex_ediel_technical_ack', 'ACL', 'FUNCTION contrl_route_without_reference_v1(p public.ediel_route_profiles, p_application text, p_source_family text)'),
 ('gridex_ediel_transport', 'ACL', 'FUNCTION resend_pending_v1(p_company_id uuid, p_message_id uuid)'),
 ('gridex_method_expectations', 'ACL', 'FUNCTION reanchor_after_resend_v1(p_message public.ediel_messages, p_binding gridex_method_expectations.bindings)'),
 ('gridex_unattributed_intake', 'ACL', 'FUNCTION repeats_file_v1(p_match_payload jsonb, p_raw_payload text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION reader_version_v1()'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION kept_version_v1()'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION use_kept_reading_v1(p_reader text, p_hash bytea)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION kept_reading_v1(p_reader text, p_key text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION series_of_v1(p_raw text, p_raw_hash text, p_transaction text)'),
 ('gridex_utilts_binding', 'ACL', 'FUNCTION series_tokens_v1(p_tokens jsonb, p_transaction text)'),
 ('gridex_utilts_issuer', 'ACL', 'FUNCTION read_v1(p_company uuid, p_source uuid, p_transaction text)'),
 ]
 collection15_readers=['gridex_e66_intake.decided_rejection_facet_v1', 'gridex_ediel_ack_guide.original_parties_v1', 'gridex_ediel_technical_ack.answering_mailbox_v1', 'gridex_ediel_technical_ack.contrl_route_without_reference_v1', 'gridex_ediel_technical_ack.file_mail_v1', 'gridex_ediel_transport.confirmed_missing_at_v1', 'gridex_ediel_transport.current_receipts_v1', 'gridex_unattributed_intake.repeats_file_v1', 'gridex_utilts_binding.reader_version_v1', 'gridex_utilts_binding.remember_reading_v1', 'gridex_utilts_binding.source_hash_v1']
 collection15_schemas=[('-', 'SCHEMA', 'gridex_e66_metering_stage')]
 # The capture grants nobody anything on them: the scope holds the identity, and there must be no such object in it.
 collection15_ungranted=[('-', 'ACL', 'SCHEMA gridex_e66_metering_stage')]
 before,after=newest['expected'],last15['expected']
 added={*collection15_acl,*collection15_schemas,*collection15_ungranted,*(key for key in collection15_pins if key not in newest['selected'] and key not in collection15_writer_only)}
 assert len(added)==72 and last15['selected']==newest['selected']|added and not added&newest['selected']
 assert {key for key in added&set(before) if key[1]=='FUNCTION' and before[key]==after[key]}==set(collection15_joined)
 # They existed outside the scope with another text.
 assert {key for key in added&set(before) if key[1]=='FUNCTION' and before[key]!=after[key]}==set([('gridex_unattributed_intake', 'FUNCTION', 'repeats_file_v1(jsonb, text)'), ('gridex_utilts_binding', 'FUNCTION', 'application_normalized_hash_v1(public.normalized_metering_values)'), ('gridex_utilts_binding', 'FUNCTION', 'application_value_hash_v1(public.metering_values)')])
 assert all(before[key]==after[key] for key in added&set(before) if key[1]!='FUNCTION')
 assert not {*collection15_ungranted}&(set(before)|set(after))
 assert not {*collection15_writer_only}&last15['selected']
 assert len(last15['selected'])==1223 and last15['relation_keys']==newest['relation_keys']
 assert last15['reader_names']==newest['reader_names']|set(collection15_readers) and not newest['reader_names']&set(collection15_readers)
 assert {key for key in newest['selected'] if before.get(key)!=after.get(key)}=={key for key in collection15_pins if key in newest['selected'] and key not in collection15_carried}
 assert last15['guard_catalog_sha256']=='189b4206c09a5392aba8707f26f8cf271861a2f254de4d7699e96a8095990100'
 origins={path.split('/')[-1][:14]:pathlib.Path(path).read_bytes().decode() for path in ['supabase/migrations/20261222100000_ediel_smode_request_ledger.sql', 'supabase/migrations/20261223700200_ediel_smode_repeat_scope.sql', 'supabase/migrations/20270103110000_ediel_shared_address_file_contrl.sql', 'supabase/migrations/20270120602000_ediel_prodat_receive_every_subtype.sql', 'supabase/migrations/20270120641001_prodat_original_spacing.sql', 'supabase/migrations/20270120646001_e66_point_delivery.sql', 'supabase/migrations/20270120647001_contrl_without_application_reference.sql', 'supabase/migrations/20270120652001_e66_request_point_delivery.sql', 'supabase/migrations/20270120653001_e66_stuck_delivery_decisions.sql', 'supabase/migrations/20270120653101_e66_newer_file_other_period.sql', 'supabase/migrations/20270120653201_e66_reply_after_unrequested_file.sql', 'supabase/migrations/20270120654001_e66_series_outcomes.sql', 'supabase/migrations/20270120654051_reused_reference_single_message.sql', 'supabase/migrations/20270120654101_e66_reply_before_use.sql', 'supabase/migrations/20270120655001_production_attestation.sql', 'supabase/migrations/20270120659201_sharing_metering_values.sql', 'supabase/migrations/20270120663001_ediel_outbox_turns.sql', 'supabase/migrations/20270120663101_e66_large_files.sql', 'supabase/migrations/20270120665001_ediel_requeue_keeps_origin.sql', 'supabase/migrations/20270120672001_e66_service_company_series.sql', 'supabase/migrations/20270120673101_e66_checks_before_lock.sql', 'supabase/migrations/20270120675001_method_watch_after_resend.sql', 'supabase/migrations/20270120677001_cases_stay_unless_pointless.sql', 'supabase/migrations/20270120678001_e66_answers_per_series.sql']}
 for key,(digest,origin,migrations) in collection15_pins.items():
  text=after[key]
  assert last15['sha'](text)==digest and (before.get(key)==text)==(key in collection15_joined or key in collection15_carried),key
  assert origin in ('literal','edited'),key
  for migration in migrations:
   if origin=='literal':assert body_text(text) in origins[migration],key
   else:assert key[2].split('(')[0] in origins[migration],key
  # No guard loses its fixed search path or changes between caller and definer rights.
  head=text.split(' AS $',1)[0]
  assert re.search(r"\bSET search_path TO ",head),key
  if key in before:assert (' SECURITY DEFINER' in head)==(' SECURITY DEFINER' in before[key].split(' AS $',1)[0]),key
 # The portal check of new_business_status_v1 keeps every one of its conditions under another name.
 assert after[('gridex_ediel_readiness', 'FUNCTION', 'portal_evidence_status_v1(uuid, text, text, jsonb)')].replace('.portal_evidence_status_v1(','.new_business_status_v1(')==before[('gridex_ediel_readiness', 'FUNCTION', 'new_business_status_v1(uuid, text, text, jsonb)')]
 # Nothing is opened. A grant among them is the one which the function had before, and it is for the service role only.
 for key in {*collection15_acl,*collection15_installed_acl}:
  assert after[key].startswith('REVOKE ALL ON FUNCTION ') and ' FROM PUBLIC;' in after[key] and not re.search(r' TO (?:anon|authenticated|PUBLIC)\b',after[key]),key
  if ' TO ' in after[key]:assert key in [('public', 'ACL', 'FUNCTION gridex_ediel_smode_case_points_v1(p_company_id uuid, p_case_id uuid)'), ('public', 'ACL', 'FUNCTION gridex_ediel_smode_effective_v1(p_at timestamp with time zone)'), ('public', 'ACL', 'FUNCTION gridex_ediel_smode_minute_v1(p_value text)'), ('public', 'ACL', 'FUNCTION gridex_ediel_smode_now_v1()')] and before[key]==after[key],key
 # The installation is the preceding one with the current bodies, and with the new ones after its last body.
 install=lambda state,key:state['expected'][key].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
 position={install(newest,key):key for key in before if key[1]=='FUNCTION'}
 earlier=list(newest['current_guard_replacements']());statement_of=lambda key:install(newest,key)
 # The first one is now read by the second one, so it is installed before it.
 callee,reader=statement_of(('gridex_received_sources', 'FUNCTION', 'received_prodat_spacing_v1(text)')),statement_of(('gridex_ack_authority', 'FUNCTION', 'prodat_original_edition_v1(text, text)'))
 earlier.remove(callee);earlier.insert(earlier.index(reader),callee)
 planned=[]
 for statement in earlier:
  planned.append(install(last15,position[statement]) if statement in position else statement)
  if position.get(statement)==collection14_installed[-1]:planned+=[install(last15,key) for key in collection15_installed]
 tokens=install(last15,('gridex_utilts_binding','FUNCTION','stored_contract_tokens_v1(uuid, uuid, text, boolean)'))
 wrapper=install(last15,('gridex_utilts_binding','FUNCTION','stored_contract_tokens_v1(uuid, uuid, text)'))
 planned.remove(tokens)
 planned.insert(planned.index(wrapper),tokens)
 planned+=[after[key] for key in collection15_installed_acl]
 # The default grants of schema public are taken back by name.
 planned+=['REVOKE ALL ON FUNCTION public.gridex_ediel_smode_case_points_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;', 'REVOKE ALL ON FUNCTION public.gridex_ediel_smode_effective_v1(timestamp with time zone) FROM PUBLIC, anon, authenticated;', 'REVOKE ALL ON FUNCTION public.gridex_ediel_smode_minute_v1(text) FROM PUBLIC, anon, authenticated;', 'REVOKE ALL ON FUNCTION public.gridex_ediel_smode_now_v1() FROM PUBLIC, anon, authenticated;']
 assert last15['current_guard_replacements']()==planned and len(planned)==len(earlier)+53+39+4
 for key in collection15_installed:
  # A guard must be in the qualified scope. A writer body must at least be in the captured schema.
  if key in collection15_writer_only:text=after.pop(key)
  else:last15['function_keys'].remove(key)
  try:last15['current_guard_replacements']()
  except RuntimeError as err:assert 'guard definition missing' in str(err)
  else:raise AssertionError(('unqualified guard admitted',key))
  if key in collection15_writer_only:after[key]=text
  else:last15['function_keys'].add(key)
`
  // The pins are longer than one command line argument may be.
  execFileSync('python3', ['-'], {cwd: root, input: python, stdio: ['pipe', 'pipe', 'pipe']})
})

it('pins the exact 9bf7c287 -> 836f2d95 guard-scope delta to two inspection-reader schema USAGE grants', {timeout: 60_000}, () => {
  if (!priceSeriesInspectionSchemas.includes(currentFixtureSchemaSha)) return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','78871019f:supabase/schema.sql'],text=True))
new=run(subprocess.check_output(['git','show','928fc621f:supabase/schema.sql'],text=True))
assert hashlib.sha256(new['schema_source'].encode()).hexdigest()=='836f2d95f9b107b9f21db311677666604a62e3c3427faead984f07ef162b0ebd'
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
o={tuple(x['identity']):x['definition_sha256'] for x in old['canonical_selection']}
n={tuple(x['identity']):x['definition_sha256'] for x in new['canonical_selection']}
changed=sorted(k for k in set(o)|set(n) if o.get(k)!=n.get(k))
assert changed==[('-','ACL','SCHEMA gridex_ediel_retention'),('-','ACL','SCHEMA public')],changed
grant='GRANT USAGE ON SCHEMA %s TO gridex_price_series_inspection_reader;'
for key,schema in zip(changed,['gridex_ediel_retention','public']):
 before=old['expected'][key].splitlines();after=new['expected'][key].splitlines()
 assert [l for l in after if l not in before]==[grant%schema] and all(l in after for l in before),key
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('pins an empty 836f2d95 -> 800b91b2 guard-scope delta (20261203120000 is outside every guard identity)', {timeout: 60_000}, () => {
  if (!priceSeriesInspectionSchemas.includes(currentFixtureSchemaSha)) return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','928fc621f:supabase/schema.sql'],text=True))
new=run(subprocess.check_output(['git','show','0949a053b1a0204ec908753abe9d92a913093356:supabase/schema.sql'],text=True))
assert hashlib.sha256(new['schema_source'].encode()).hexdigest()=='800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28'
assert old['price_series_inspection_schema'] and new['price_series_inspection_schema']
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
assert old['canonical_selection']==new['canonical_selection']
assert all(old['expected'][tuple(x['identity'])]==new['expected'][tuple(x['identity'])] for x in new['canonical_selection'] if tuple(x['identity']) in new['expected'])
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('pins an empty 800b91b2 -> 4a4a4050 guard-scope delta (P9 20261204100000 only narrows 18 non-guard table ACLs)', {timeout: 60_000}, () => {
  if (!priceSeriesInspectionSchemas.includes(currentFixtureSchemaSha)) return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','0949a053b1a0204ec908753abe9d92a913093356:supabase/schema.sql'],text=True))
new=run(subprocess.check_output(['git','show','a3799de08c23295741db7ad3f768a9d057cbaa56:supabase/schema.sql'],text=True))
assert hashlib.sha256(new['schema_source'].encode()).hexdigest()=='4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365'
assert hashlib.sha256(old['schema_source'].encode()).hexdigest()=='800b91b29e6452a09dfc152c60431d2f2c17e56b7edc9656326041e5aed2bc28'
assert old['price_series_inspection_schema'] and new['price_series_inspection_schema']
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
assert old['canonical_selection']==new['canonical_selection'] and old['guard_catalog_sha256']==new['guard_catalog_sha256']
changed=sorted(k for k in set(old['expected'])|set(new['expected']) if old['expected'].get(k)!=new['expected'].get(k))
assert len(changed)==18 and all(k[0]=='public' and k[1]=='ACL' and k[2].startswith('TABLE ') for k in changed),changed
sel={tuple(x['identity']) for x in new['canonical_selection']}
assert not sel.intersection(changed)
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('pins an empty 4a4a4050 -> 52401c3f guard-scope delta (P11 20261204163000/163100 add only ten fresh-install legacy tables)', {timeout: 60_000}, () => {
  if (currentFixtureSchemaSha !== '52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff') return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','a3799de08c23295741db7ad3f768a9d057cbaa56:supabase/schema.sql'],text=True))
new=run(pathlib.Path('supabase/schema.sql').read_bytes().decode())
assert hashlib.sha256(old['schema_source'].encode()).hexdigest()=='4a4a4050d2dcf8244a84a0ba81916387a93150c24f956f916d40537aaf800365'
assert old['price_series_inspection_schema'] and new['price_series_inspection_schema']
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
assert old['canonical_selection']==new['canonical_selection'] and old['guard_catalog_sha256']==new['guard_catalog_sha256']
changed=sorted(k for k in set(old['expected'])|set(new['expected']) if old['expected'].get(k)!=new['expected'].get(k))
assert len(changed)==154 and all(k not in old['expected'] for k in changed),changed
sel={tuple(x['identity']) for x in new['canonical_selection']}
assert not sel.intersection(changed)
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('pins an empty 52401c3f -> f4b6432f guard-scope delta (PR #1289 retention purge 20261205100000..100300)', {timeout: 60_000}, () => {
  if (currentFixtureSchemaSha !== 'f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55') return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','231b212d4c0899e15883733fbc3a95717c220cea:supabase/schema.sql'],text=True))
new=run(pathlib.Path('supabase/schema.sql').read_bytes().decode())
assert hashlib.sha256(old['schema_source'].encode()).hexdigest()=='52401c3f97f2180560001ef945c1b8c26fb5dd03d4318c73bd011db983d3a8ff'
assert old['price_series_inspection_schema'] and new['price_series_inspection_schema']
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
assert old['canonical_selection']==new['canonical_selection'] and old['guard_catalog_sha256']==new['guard_catalog_sha256']
changed=sorted(k for k in set(old['expected'])|set(new['expected']) if old['expected'].get(k)!=new['expected'].get(k))
mod=[k for k in changed if k in old['expected']]
assert len(changed)==55 and mod==[('gridex_ediel_retention','FUNCTION','audit19_source_contract_v1(text)'),('public','FUNCTION','gridex_customer_erasure_apply_v1(uuid, uuid, uuid, uuid, text[])'),('public','FUNCTION','gridex_customer_erasure_scope_v1(uuid, uuid, jsonb, jsonb)'),('public','FUNCTION','gridex_customer_erasure_violations_v1(uuid, uuid)')],changed
sel={tuple(x['identity']) for x in new['canonical_selection']}
assert not sel.intersection(changed)
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('pins an empty f4b6432f -> c7756e00 guard-scope delta (PR #1291 audit19 forwards 20261206090000/090100)', {timeout: 60_000}, () => {
  if (currentFixtureSchemaSha !== 'c7756e00060211f86475fcb9215d357337d93fb1da98b31c6612674a9f120add') return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','7e1421591613c7a00d420e350fbb5b98dfc26d6e:supabase/schema.sql'],text=True))
new=run(pathlib.Path('supabase/schema.sql').read_bytes().decode())
assert hashlib.sha256(old['schema_source'].encode()).hexdigest()=='f4b6432f61c25e44c95c77b4e14990c8a2a2d72042d810b0a168c28b75c17a55'
assert old['price_series_inspection_schema'] and new['price_series_inspection_schema']
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
assert old['canonical_selection']==new['canonical_selection'] and old['guard_catalog_sha256']==new['guard_catalog_sha256']
changed=sorted(k for k in set(old['expected'])|set(new['expected']) if old['expected'].get(k)!=new['expected'].get(k))
assert changed==[('gridex_ediel_retention','FUNCTION','audit19_source_contract_v1(text)')],changed
sel={tuple(x['identity']) for x in new['canonical_selection']}
assert not sel.intersection(changed)
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it.each(['missing', 'failed', 'duplicate', 'substituted'] as const)('refuses declaration-guard forward receipt with %s evidence', async shape => {
  if (!declarationGuardProfile) {
    receipt.current_dependency_executions = [{path: declarationGuardPath, status: 'PASS', exit_code: 0}]
  } else {
    const executions = receipt.current_dependency_executions as Array<Record<string, unknown>>
    if (shape === 'missing') executions.pop()
    if (shape === 'failed') executions[0].exit_code = 1
    if (shape === 'duplicate') executions.push({...executions[0]})
    if (shape === 'substituted') executions[0].git_blob_oid = '0'.repeat(40)
  }
  await expect(load('current')).rejects.toThrow('db01_native_exact_declaration_guard_forward_required')
})

it('pins an empty d7f592e7 -> 42bc6c41 guard-scope delta (PR #1295 20261207200000..200200)', {timeout: 60_000}, () => {
  if (currentFixtureSchemaSha !== '42bc6c41326eb3d8e49023493630d228f88360ca273de879c5347261f0adb6d0') return
  const python = String.raw`import hashlib,json,os,pathlib,subprocess,sys,tempfile,textwrap
s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
s=textwrap.dedent(s.split('cat > "$DB01_PRIVATE/qualify-current-guards.py" <<\'PY\'\n',1)[1].split('\n          PY',1)[0]).split('mode=sys.argv[1]',1)[0]
def run(source):
 with tempfile.TemporaryDirectory() as d:
  (pathlib.Path(d)/'supabase').mkdir();(pathlib.Path(d)/'supabase/schema.sql').write_text(source)
  r=pathlib.Path(d)/'receipt.json';r.write_text(json.dumps({'root_source':{'blobs':{'supabase/schema.sql':{'sha256':hashlib.sha256(source.encode()).hexdigest()}}}}))
  os.environ['CURRENT_ROOT']=d;os.environ['GRIDEX_DB01_NATIVE_RECEIPT']=str(r);e={};exec(s,e)
  return e
old=run(subprocess.check_output(['git','show','b2cf87a6c4bffedbb0f3de2226f544b72341761b:supabase/schema.sql'],text=True))
new=run(pathlib.Path('supabase/schema.sql').read_bytes().decode())
assert hashlib.sha256(old['schema_source'].encode()).hexdigest()=='d7f592e77d6836e77f6f81eb5fa6056f64afde52b7a5abd9aa17894b2deecf2d'
assert old['price_series_inspection_schema'] and new['price_series_inspection_schema']
assert old['reader_names']==new['reader_names'] and old['names']==new['names'] and old['relation_keys']==new['relation_keys']
assert old['canonical_selection']==new['canonical_selection'] and old['guard_catalog_sha256']==new['guard_catalog_sha256']
changed=sorted(k for k in set(old['expected'])|set(new['expected']) if old['expected'].get(k)!=new['expected'].get(k))
assert changed==[('gridex_ediel_retention','FUNCTION','audit19_source_contract_v1(text)'),('public','FUNCTION','gridex_customer_erasure_plan_v1(uuid, uuid)'),('public','FUNCTION','gridex_customer_retention_until_v1(uuid)')],changed
sel={tuple(x['identity']) for x in new['canonical_selection']}
assert not sel.intersection(changed)
`
  expect(() => execFileSync('python3', ['-c', python], {cwd: root, stdio: ['pipe', 'pipe', 'pipe']})).not.toThrow()
})

it('refuses mismatched guard surroundings and missing actual reader API visibility', async () => {
  const result = receipt.current_guard_result as Record<string, unknown>
  result.mismatches = [{identity: ['gridex_customer_masterdata', 'TABLE', 'preparations']}]
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
  result.mismatches = []
  const api = receipt.current_api_schema_result as {rpc_paths: string[]}
  api.rpc_paths.splice(0, 1)
  await expect(load('current')).rejects.toThrow('db01_native_actual_current_guard_qualification_required')
})


// Exercise both actual inventory branches before any backend/native work. The
// existing declaration parser alone cannot detect a stale runtime count.
it.each((['admission', 'qualification'] as const).flatMap(stage =>
  (['valid', 'duplicate', 'missing', 'extra', 'missing-git-blob'] as const).map(change => [stage, change] as const))) (
  'executes workflow runtime inventory %s with actual Git blobs for %s', (stage, change) => {
  const python = String.raw`import ast,hashlib,json,pathlib,re,subprocess,sys,textwrap
receipt=json.loads(sys.stdin.read())
workflow=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
stage,change=sys.argv[1:3]
programs=[ast.parse(textwrap.dedent(x)) for x in re.findall(r"<<'PY'[^\n]*\n([\s\S]*?)\n {10}PY(?:\n|$)",workflow)]
# Evaluate the actual runtime If and its refusal body, not a copied predicate.
if stage=='admission':
 matches=[node for program in programs for node in program.body if isinstance(node,ast.If) and 'len(required)' in ast.unparse(node.test)]
else:
 matches=[node for program in programs for node in program.body if isinstance(node,ast.If) and "len(receipt['required_input_paths'])" in ast.unparse(node.test)]
assert len(matches)==1,(stage,len(matches))
metadata=subprocess.check_output(['git','ls-tree','-r','-z','--full-tree','HEAD'])
blobs={}
for entry in metadata.split(b'\0'):
 if not entry:continue
 fields,name=entry.split(b'\t',1);mode,kind,oid=fields.decode().split()
 if kind=='blob':blobs[name.decode()]={'mode':mode,'git_blob_oid':oid}
producer='lib/ediel/testing/agtEngine.ts'
blobs[producer]['sha256']=hashlib.sha256(subprocess.check_output(['git','show','HEAD:'+producer])).hexdigest()
receipt['root_source']['blobs']=blobs
basis=receipt['historical_source_basis']
env={'required':receipt['required_input_paths'],'current':receipt['root_source'],'receipt':receipt,'basis':basis,'producer':producer}
# Qualification source constants are taken from the same actual runtime program.
if stage=='qualification':
 for program in programs:
  for node in program.body:
   if isinstance(node,ast.Assign) and len(node.targets)==1 and isinstance(node.targets[0],ast.Name) and node.targets[0].id in ('expected_overlay','dependencies'):
    exec(compile(ast.Module(body=[node],type_ignores=[]),'<actual-runtime-source-constant>','exec'),env)
if change=='duplicate':env['required'][-1]=env['required'][0]
if change=='missing':env['required'].pop()
if change=='extra':env['required'].append(next(x for x in blobs if x not in env['required']))
if change=='missing-git-blob':del blobs[producer if stage=='qualification' else env['required'][-1]]
try:
 exec(compile(ast.Module(body=matches,type_ignores=[]),'<actual-runtime-inventory-'+stage+'>','exec'),env)
 print(json.dumps({'admitted':True,'requiredCount':len(env['required']),'uniqueRequiredCount':len(set(env['required'])),'actualGitBlobs':len(blobs)}))
except (RuntimeError,KeyError) as error:
 print(json.dumps({'admitted':False,'reason':str(error),'requiredCount':len(env['required']),'uniqueRequiredCount':len(set(env['required'])),'actualGitBlobs':len(blobs)}))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python, stage, change], {
    cwd: root, encoding: 'utf8', input: JSON.stringify(receipt), maxBuffer: 32 * 1024 * 1024,
  })) as {admitted: boolean; requiredCount: number; uniqueRequiredCount: number; actualGitBlobs: number}
  expect(observed.admitted).toBe(change === 'valid')
  expect(observed.actualGitBlobs).toBeGreaterThan(59)
  if (change === 'valid') {
    expect(observed.requiredCount).toBe(59)
    expect(observed.uniqueRequiredCount).toBe(59)
  }
})

// Execute the actual workflow dependency admission statements, before backend
// work, over committed package bytes and explicit installed-version fixtures.
it.each((['ediel-db01-current-native.yml', 'ediel-sc071-native.yml'] as const).flatMap(workflow =>
  (['valid', 'wrong-scope', 'wrong-version', 'wrong-integrity', 'wrong-resolved', 'extra-dependency',
    'extra-lock-field', 'missing-override', 'unknown-override', 'zod-change', 'changed-base', 'wrong-installed-version'] as const)
    .map(change => [workflow, change] as const)))(
  'executes dependency admission %s and rejects unqualified %s', (workflow, change) => {
  const python = String.raw`import ast,copy,hashlib,json,pathlib,re,subprocess,sys,tempfile,textwrap,types
repo=pathlib.Path.cwd();packet=repo;workflow=sys.argv[1];shape=sys.argv[2]
path='.github/workflows/'+workflow
s=(packet/path).read_text();programs=[textwrap.dedent(x) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",s,re.S)]
isdb=workflow=='ediel-db01-current-native.yml';program=programs[0] if isdb else next(x for x in programs if 'sc071_candidate_dependency_inputs_unqualified' in x)
tree=ast.parse(program);nodes=[];active=False
for n in tree.body:
 if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id==('dependency_paths' if isdb else 'paths'):active=True
 if active:
  if isdb and isinstance(n,ast.For) and ast.unparse(n.iter)=='expected_sql_hashes.items()':break
  if not isdb and isinstance(n,ast.Expr) and 'dependency-inputs.json' in ast.unparse(n):break
  nodes.append(n)
a=json.loads(subprocess.check_output(['git','show','3244da112d35ca2b8660e920cde849fce6b17732:package.json'],cwd=repo));b=json.loads(subprocess.check_output(['git','show','3244da112d35ca2b8660e920cde849fce6b17732:package-lock.json'],cwd=repo))
if shape=='wrong-scope':a['overrides']['other']=a['overrides'].pop('mailauth')
if shape=='wrong-version':a['overrides']['mailauth']['undici']='8.12.3';b['packages']['node_modules/undici']['version']='8.12.3'
if shape=='wrong-integrity':b['packages']['node_modules/undici']['integrity']='sha512-wrong'
if shape=='wrong-resolved':b['packages']['node_modules/undici']['resolved']='https://example.invalid/undici-8.12.2.tgz'
if shape=='extra-dependency':a['dependencies']['unexpected']='1.0.0'
if shape=='extra-lock-field':b['packages']['node_modules/undici']['unexpected']=True
if shape=='missing-override':del a['overrides']['mailauth']
if shape=='unknown-override':a['overrides']['undici']='8.12.2'
if shape=='zod-change':a['dependencies']['zod']='4.6.8'
with tempfile.TemporaryDirectory(prefix='undici-admission-fixture-') as d:
 root=pathlib.Path(d);base=root/'base';base.mkdir();evidence=root/'evidence';evidence.mkdir()
 for p,v in [('package.json',a),('package-lock.json',b)]:
  # Positive uses actual committed bytes, mutations intentionally recompute identities.
  (root/p).write_bytes(subprocess.check_output(['git','show','3244da112d35ca2b8660e920cde849fce6b17732:'+p],cwd=repo) if shape in ('valid','changed-base','wrong-installed-version') else (json.dumps(v,indent=2)+'\n').encode())
  if isdb:
   oid={'package.json':'bf3a30b706a96bacf8dbcf158ed99ae405881689','package-lock.json':'0e19ad13ea476c169f63f0cb8f6c4d2164c13847'}[p]
   prior=subprocess.check_output(['git','show',oid],cwd=repo)
  else:
   revision=json.loads((repo/'quality/audits/ediel-masterplan-v2/sc071-revocation/export-feedback-inputs.json').read_text())['base_sha']
   prior=subprocess.check_output(['git','show',revision+':'+p],cwd=repo)
  (base/p).write_bytes(prior)
 def meta(data):return {'mode':'100644','git_blob_oid':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest(),'sha256':hashlib.sha256(data).hexdigest()}
 blobs={p:meta((root/p).read_bytes()) for p in ['package.json','package-lock.json']};baseblobs={p:meta((base/p).read_bytes()) for p in blobs}
 if shape=='changed-base':
  (base/'package.json').write_text('{}');baseblobs['package.json']=meta(b'{}')
 for name,version in {'source-map-js':'1.2.2','mailauth':'7.3.1','pdf-lib':'1.17.1','xlsx':'0.20.3','zod':'4.6.7','undici':('8.12.3' if shape=='wrong-installed-version' else '8.12.2')}.items():
  p=root/'node_modules'/name/'package.json';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps({'version':version}))
 def check_output(args,**kw):
  if args[:3]==['git','cat-file','blob']:return subprocess.check_output(args,cwd=repo)
  if args==['node','--version']:return 'v22.19.0\n'
  if args[:2]==['node','-p']:
   if 'sharp' in args[2]:return '0.35.5\n'
   if 'source-map-js' in args[2]:return '1.2.2\n'
  raise RuntimeError('Unexpected subprocess '+repr(args))
 env={'hashlib':hashlib,'json':json,'subprocess':types.SimpleNamespace(check_output=check_output),'root':root,'candidate':root,'base':base,'pathlib':pathlib,'re':re,'baseline':{'blobs':baseblobs},'current':{'blobs':blobs},'os':types.SimpleNamespace(environ={'SC071_EVIDENCE':str(evidence)})}
 try:
  exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-dependency-admission>','exec'),env);result={'accepted':True}
 except (RuntimeError,AssertionError,KeyError) as e:result={'accepted':False,'error':str(e)}
 # Exact semantic normalizer is independently executed on each mutation too,
 # ensuring refusal is not only an opaque pair-hash outcome.
 if 'qualify_mailauth_undici' in env:
  try:env['qualify_mailauth_undici'](root);result['normalizerAccepted']=True
  except (RuntimeError,AssertionError,KeyError) as e:result.update(normalizerAccepted=False,normalizerError=str(e))
 print(json.dumps(result))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python, workflow, change], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })) as {accepted: boolean; normalizerAccepted?: boolean}
  expect(observed.accepted).toBe(change === 'valid')
  if (change !== 'changed-base' && change !== 'wrong-installed-version') {
    expect(observed.normalizerAccepted).toBe(change === 'valid')
  }
})


// Execute the actual workflow dependency admission statements, before backend
// work, over committed package bytes and explicit installed-version fixtures.
it.each((['ediel-db01-current-native.yml', 'ediel-sc071-native.yml'] as const).flatMap(workflow =>
  (['valid', 'wrong-scope', 'wrong-version', 'wrong-integrity', 'wrong-resolved', 'forge-version', 'extra-dependency',
    'extra-lock-field', 'missing-override', 'undici-change', 'zod-change', 'changed-base', 'wrong-installed-version'] as const)
    .map(change => [workflow, change] as const)))(
  'executes forge/joi dependency admission %s and rejects unqualified %s', (workflow, change) => {
  const python = String.raw`import ast,copy,hashlib,json,pathlib,re,subprocess,sys,tempfile,textwrap,types
repo=pathlib.Path.cwd();packet=repo;workflow=sys.argv[1];shape=sys.argv[2]
path='.github/workflows/'+workflow
s=(packet/path).read_text();programs=[textwrap.dedent(x) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",s,re.S)]
isdb=workflow=='ediel-db01-current-native.yml';program=programs[0] if isdb else next(x for x in programs if 'sc071_candidate_dependency_inputs_unqualified' in x)
tree=ast.parse(program);nodes=[];active=False
for n in tree.body:
 if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id==('dependency_paths' if isdb else 'paths'):active=True
 if active:
  if isdb and isinstance(n,ast.For) and ast.unparse(n.iter)=='expected_sql_hashes.items()':break
  if not isdb and isinstance(n,ast.Expr) and 'dependency-inputs.json' in ast.unparse(n):break
  nodes.append(n)
frozen={p:subprocess.check_output(['git','show','c94f9cb2fd9a6aa66bc3b66ccb18ed4ac16dd2bb:'+p],cwd=repo) for p in ('package.json','package-lock.json')}
a=json.loads(frozen['package.json']);b=json.loads(frozen['package-lock.json'])
if shape=='wrong-scope':a['overrides']['other']={'joi':a['overrides']['mailauth'].pop('joi')}
if shape=='wrong-version':a['overrides']['mailauth']['joi']='18.3.2';b['packages']['node_modules/joi']['version']='18.3.2'
if shape=='wrong-integrity':b['packages']['node_modules/joi']['integrity']='sha512-wrong'
if shape=='wrong-resolved':b['packages']['node_modules/node-forge']['resolved']='https://example.invalid/node-forge-1.4.2.tgz'
if shape=='forge-version':b['packages']['node_modules/node-forge']['version']='1.4.3'
if shape=='extra-dependency':a['dependencies']['unexpected']='1.0.0'
if shape=='extra-lock-field':b['packages']['node_modules/joi']['unexpected']=True
if shape=='missing-override':del a['overrides']['mailauth']['joi']
if shape=='undici-change':a['overrides']['mailauth']['undici']='8.12.3'
if shape=='zod-change':a['dependencies']['zod']='4.6.8'
with tempfile.TemporaryDirectory(prefix='forge-joi-admission-fixture-') as d:
 root=pathlib.Path(d);base=root/'base';base.mkdir();evidence=root/'evidence';evidence.mkdir()
 for p,v in [('package.json',a),('package-lock.json',b)]:
  # Positive uses actual committed bytes, mutations intentionally recompute identities.
  (root/p).write_bytes(frozen[p] if shape in ('valid','changed-base','wrong-installed-version') else (json.dumps(v,indent=2)+'\n').encode())
  if isdb:
   oid={'package.json':'bf3a30b706a96bacf8dbcf158ed99ae405881689','package-lock.json':'0e19ad13ea476c169f63f0cb8f6c4d2164c13847'}[p]
   prior=subprocess.check_output(['git','show',oid],cwd=repo)
  else:
   revision=json.loads((repo/'quality/audits/ediel-masterplan-v2/sc071-revocation/export-feedback-inputs.json').read_text())['base_sha']
   prior=subprocess.check_output(['git','show',revision+':'+p],cwd=repo)
  (base/p).write_bytes(prior)
 def meta(data):return {'mode':'100644','git_blob_oid':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest(),'sha256':hashlib.sha256(data).hexdigest()}
 blobs={p:meta((root/p).read_bytes()) for p in ['package.json','package-lock.json']};baseblobs={p:meta((base/p).read_bytes()) for p in blobs}
 if shape=='changed-base':
  (base/'package.json').write_text('{}');baseblobs['package.json']=meta(b'{}')
 for name,version in {'source-map-js':'1.2.2','mailauth':'7.3.1','pdf-lib':'1.17.1','xlsx':'0.20.3','zod':'4.6.7','undici':'8.12.2','node-forge':'1.4.2','joi':('18.3.0' if shape=='wrong-installed-version' else '18.3.1')}.items():
  p=root/'node_modules'/name/'package.json';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps({'version':version}))
 def check_output(args,**kw):
  if args[:3]==['git','cat-file','blob']:return subprocess.check_output(args,cwd=repo)
  if args==['node','--version']:return 'v22.19.0\n'
  if args[:2]==['node','-p']:
   if 'sharp' in args[2]:return '0.35.5\n'
   if 'source-map-js' in args[2]:return '1.2.2\n'
  raise RuntimeError('Unexpected subprocess '+repr(args))
 env={'hashlib':hashlib,'json':json,'subprocess':types.SimpleNamespace(check_output=check_output),'root':root,'candidate':root,'base':base,'pathlib':pathlib,'re':re,'baseline':{'blobs':baseblobs},'current':{'blobs':blobs},'os':types.SimpleNamespace(environ={'SC071_EVIDENCE':str(evidence)})}
 try:
  exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-dependency-admission>','exec'),env);result={'accepted':True}
 except (RuntimeError,AssertionError,KeyError) as e:result={'accepted':False,'error':str(e)}
 # Exact semantic normalizer is independently executed on each mutation too,
 # ensuring refusal is not only an opaque pair-hash outcome.
 if 'qualify_forge_joi' in env:
  try:env['qualify_forge_joi'](root);result['normalizerAccepted']=True
  except (RuntimeError,AssertionError,KeyError) as e:result.update(normalizerAccepted=False,normalizerError=str(e))
 print(json.dumps(result))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python, workflow, change], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })) as {accepted: boolean; normalizerAccepted?: boolean}
  expect(observed.accepted).toBe(change === 'valid')
  if (change !== 'changed-base' && change !== 'wrong-installed-version') {
    expect(observed.normalizerAccepted).toBe(change === 'valid')
  }
})


// Execute the actual workflow dependency admission statements, before backend
// work, over committed package bytes and explicit installed-version fixtures.
it.each((['ediel-db01-current-native.yml', 'ediel-sc071-native.yml'] as const).flatMap(workflow =>
  (['valid', 'wrong-tuple', 'wrong-integrity', 'wrong-resolved', 'extra-lock-field', 'extra-dependency', 'mixed-pair', 'changed-base', 'wrong-installed-version', 'forge-installed-version', 'joi-installed-version', 'undici-change', 'zod-change', 'core-installed-version', 'playwright-installed-version', 'wrong-browser-metadata', 'changed-predecessor'] as const)
    .map(change => [workflow, change] as const)))(
  'executes Playwright successor dependency admission %s and rejects unqualified %s', (workflow, change) => {
  const python = String.raw`import ast,copy,hashlib,json,pathlib,re,subprocess,sys,tempfile,textwrap,types
repo=pathlib.Path.cwd();packet=repo;workflow=sys.argv[1];shape=sys.argv[2]
path='.github/workflows/'+workflow
s=(packet/path).read_text();programs=[textwrap.dedent(x) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",s,re.S)]
isdb=workflow=='ediel-db01-current-native.yml';program=programs[0] if isdb else next(x for x in programs if 'sc071_candidate_dependency_inputs_unqualified' in x)
tree=ast.parse(program);nodes=[];active=False
for n in tree.body:
 if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id==('dependency_paths' if isdb else 'paths'):active=True
 if active:
  if isdb and isinstance(n,ast.For) and ast.unparse(n.iter)=='expected_sql_hashes.items()':break
  if not isdb and isinstance(n,ast.Expr) and 'dependency-inputs.json' in ast.unparse(n):break
  nodes.append(n)
frozen={p:subprocess.check_output(['git','show','baa20cb1292bce83bc8b13d1ce607ffaa162f29a:'+p],cwd=repo) for p in ('package.json','package-lock.json')}
a=json.loads(frozen['package.json']);b=json.loads(frozen['package-lock.json'])
if shape=='wrong-tuple':b['packages']['node_modules/playwright']['version']='1.62.2'
if shape=='wrong-integrity':b['packages']['node_modules/playwright']['integrity']='sha512-wrong'
if shape=='wrong-resolved':b['packages']['node_modules/@playwright/test']['resolved']='https://example.invalid/test.tgz'
if shape=='extra-lock-field':b['packages']['node_modules/playwright']['unexpected']=True
if shape=='extra-dependency':a['dependencies']['unexpected']='1.0.0'
if shape=='mixed-pair':a=json.loads(subprocess.check_output(['git','show','c94f9cb2fd9a6aa66bc3b66ccb18ed4ac16dd2bb:package.json'],cwd=repo))
if shape=='undici-change':a['overrides']['mailauth']['undici']='8.12.3'
if shape=='zod-change':a['dependencies']['zod']='4.6.8'
with tempfile.TemporaryDirectory(prefix='forge-joi-admission-fixture-') as d:
 root=pathlib.Path(d);base=root/'base';base.mkdir();evidence=root/'evidence';evidence.mkdir()
 for p,v in [('package.json',a),('package-lock.json',b)]:
  # Positive uses actual committed bytes, mutations intentionally recompute identities.
  (root/p).write_bytes(frozen[p] if shape in ('valid','changed-base','wrong-installed-version') else (json.dumps(v,indent=2)+'\n').encode())
  if isdb:
   oid={'package.json':'bf3a30b706a96bacf8dbcf158ed99ae405881689','package-lock.json':'0e19ad13ea476c169f63f0cb8f6c4d2164c13847'}[p]
   prior=subprocess.check_output(['git','show',oid],cwd=repo)
  else:
   revision=json.loads((repo/'quality/audits/ediel-masterplan-v2/sc071-revocation/export-feedback-inputs.json').read_text())['base_sha']
   prior=subprocess.check_output(['git','show',revision+':'+p],cwd=repo)
  (base/p).write_bytes(prior)
 def meta(data):return {'mode':'100644','git_blob_oid':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest(),'sha256':hashlib.sha256(data).hexdigest()}
 blobs={p:meta((root/p).read_bytes()) for p in ['package.json','package-lock.json']};baseblobs={p:meta((base/p).read_bytes()) for p in blobs}
 if shape=='changed-base':
  (base/'package.json').write_text('{}');baseblobs['package.json']=meta(b'{}')
 for name,version in {'source-map-js':'1.2.2','mailauth':'7.3.1','pdf-lib':'1.17.1','xlsx':'0.20.3','zod':'4.6.7','undici':'8.12.2','node-forge':('1.4.3' if shape=='forge-installed-version' else '1.4.2'),'joi':('18.3.2' if shape=='joi-installed-version' else '18.3.1'),'@playwright/test':('1.60.0' if shape=='wrong-installed-version' else '1.62.1'),'playwright':('1.60.0' if shape=='playwright-installed-version' else '1.62.1'),'playwright-core':('1.60.0' if shape=='core-installed-version' else '1.62.1')}.items():
  p=root/'node_modules'/name/'package.json';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps({'version':version}))
 metadata=root/'node_modules/playwright-core/browsers.json'
 metadata.write_bytes((packet/'node_modules/playwright-core/browsers.json').read_bytes()+(b' ' if shape=='wrong-browser-metadata' else b''))
 def check_output(args,**kw):
  if shape=='changed-predecessor' and args==['git','cat-file','blob','f7bb37021b03a953e86e09bd57551f95d3bd1d77']:return b'{}'
  if args[:3]==['git','cat-file','blob']:return subprocess.check_output(args,cwd=repo)
  if args==['node','--version']:return 'v22.19.0\n'
  if args[:2]==['node','-p']:
   if 'sharp' in args[2]:return '0.35.5\n'
   if 'source-map-js' in args[2]:return '1.2.2\n'
  raise RuntimeError('Unexpected subprocess '+repr(args))
 env={'hashlib':hashlib,'json':json,'subprocess':types.SimpleNamespace(check_output=check_output),'root':root,'candidate':root,'base':base,'pathlib':pathlib,'re':re,'baseline':{'blobs':baseblobs},'current':{'blobs':blobs},'os':types.SimpleNamespace(environ={'SC071_EVIDENCE':str(evidence)})}
 try:
  exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-dependency-admission>','exec'),env);result={'accepted':True}
 except (RuntimeError,AssertionError,KeyError) as e:result={'accepted':False,'error':str(e)}
 # Exact semantic normalizer is independently executed on each mutation too,
 # ensuring refusal is not only an opaque pair-hash outcome.
 if 'qualify_playwright_successor' in env:
  try:env['qualify_playwright_successor'](root);result['normalizerAccepted']=True
  except (RuntimeError,AssertionError,KeyError) as e:result.update(normalizerAccepted=False,normalizerError=str(e))
 print(json.dumps(result))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python, workflow, change], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })) as {accepted: boolean; normalizerAccepted?: boolean}
  expect(observed.accepted).toBe(change === 'valid')
  if (change !== 'changed-base' && change !== 'wrong-installed-version') {
    expect(observed.normalizerAccepted).toBe(change === 'valid')
  }
})


// Execute the actual workflow dependency admission statements, before backend
// work, over committed package bytes and explicit installed-version fixtures.
it.each((['ediel-db01-current-native.yml', 'ediel-sc071-native.yml'] as const).flatMap(workflow =>
  (['valid', 'wrong-tuple', 'forge-version', 'wrong-integrity', 'wrong-resolved', 'extra-lock-field', 'other-lock-change', 'extra-dependency', 'manifest-whitespace', 'mixed-pair', 'changed-base', 'wrong-installed-version', 'forge-installed-version', 'joi-installed-version', 'undici-change', 'zod-change', 'core-installed-version', 'playwright-installed-version', 'wrong-browser-metadata', 'changed-predecessor'] as const)
    .map(change => [workflow, change] as const)))(
  'executes ws/node-forge successor dependency admission %s and rejects unqualified %s', (workflow, change) => {
  const python = String.raw`import ast,copy,hashlib,json,pathlib,re,subprocess,sys,tempfile,textwrap,types
repo=pathlib.Path.cwd();packet=repo;workflow=sys.argv[1];shape=sys.argv[2]
path='.github/workflows/'+workflow
s=(packet/path).read_text();programs=[textwrap.dedent(x) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",s,re.S)]
isdb=workflow=='ediel-db01-current-native.yml';program=programs[0] if isdb else next(x for x in programs if 'sc071_candidate_dependency_inputs_unqualified' in x)
tree=ast.parse(program);nodes=[];active=False
for n in tree.body:
 if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id==('dependency_paths' if isdb else 'paths'):active=True
 if active:
  if isdb and isinstance(n,ast.For) and ast.unparse(n.iter)=='expected_sql_hashes.items()':break
  if not isdb and isinstance(n,ast.Expr) and 'dependency-inputs.json' in ast.unparse(n):break
  nodes.append(n)
frozen={p:subprocess.check_output(['git','show','577bba5073578a27747299371e01255c9533d6e8:'+p],cwd=repo) for p in ('package.json','package-lock.json')}
a=json.loads(frozen['package.json']);b=json.loads(frozen['package-lock.json'])
if shape=='wrong-tuple':b['packages']['node_modules/ws']['version']='8.23.0'
if shape=='forge-version':b['packages']['node_modules/node-forge']['version']='1.4.3'
if shape=='wrong-integrity':b['packages']['node_modules/node-forge']['integrity']='sha512-wrong'
if shape=='wrong-resolved':b['packages']['node_modules/ws']['resolved']='https://example.invalid/ws-8.23.1.tgz'
if shape=='extra-lock-field':b['packages']['node_modules/ws']['unexpected']=True
if shape=='other-lock-change':b['packages']['node_modules/joi']['integrity']='sha512-wrong'
if shape=='extra-dependency':a['dependencies']['unexpected']='1.0.0'
if shape=='mixed-pair':b=json.loads(subprocess.check_output(['git','show','baa20cb1292bce83bc8b13d1ce607ffaa162f29a:package-lock.json'],cwd=repo))
if shape=='undici-change':a['overrides']['mailauth']['undici']='8.12.3'
if shape=='zod-change':a['dependencies']['zod']='4.6.8'
with tempfile.TemporaryDirectory(prefix='ws-forge-admission-fixture-') as d:
 root=pathlib.Path(d);base=root/'base';base.mkdir();evidence=root/'evidence';evidence.mkdir()
 for p,v in [('package.json',a),('package-lock.json',b)]:
  # Positive uses actual committed bytes, mutations intentionally recompute identities.
  (root/p).write_bytes(frozen[p] if shape in ('valid','changed-base','wrong-installed-version') or (shape=='manifest-whitespace' and p=='package-lock.json') else frozen[p]+b'\n' if shape=='manifest-whitespace' else (json.dumps(v,indent=2)+'\n').encode())
  if isdb:
   oid={'package.json':'bf3a30b706a96bacf8dbcf158ed99ae405881689','package-lock.json':'0e19ad13ea476c169f63f0cb8f6c4d2164c13847'}[p]
   prior=subprocess.check_output(['git','show',oid],cwd=repo)
  else:
   revision=json.loads((repo/'quality/audits/ediel-masterplan-v2/sc071-revocation/export-feedback-inputs.json').read_text())['base_sha']
   prior=subprocess.check_output(['git','show',revision+':'+p],cwd=repo)
  (base/p).write_bytes(prior)
 def meta(data):return {'mode':'100644','git_blob_oid':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest(),'sha256':hashlib.sha256(data).hexdigest()}
 blobs={p:meta((root/p).read_bytes()) for p in ['package.json','package-lock.json']};baseblobs={p:meta((base/p).read_bytes()) for p in blobs}
 if shape=='changed-base':
  (base/'package.json').write_text('{}');baseblobs['package.json']=meta(b'{}')
 for name,version in {'source-map-js':'1.2.2','mailauth':'7.3.1','pdf-lib':'1.17.1','xlsx':'0.20.3','zod':'4.6.7','undici':'8.12.2','ws':('8.21.0' if shape=='wrong-installed-version' else '8.23.1'),'node-forge':('1.4.2' if shape=='forge-installed-version' else '1.4.4'),'joi':('18.3.2' if shape=='joi-installed-version' else '18.3.1'),'@playwright/test':'1.62.1','playwright':('1.60.0' if shape=='playwright-installed-version' else '1.62.1'),'playwright-core':('1.60.0' if shape=='core-installed-version' else '1.62.1')}.items():
  p=root/'node_modules'/name/'package.json';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps({'version':version}))
 metadata=root/'node_modules/playwright-core/browsers.json'
 metadata.write_bytes((packet/'node_modules/playwright-core/browsers.json').read_bytes()+(b' ' if shape=='wrong-browser-metadata' else b''))
 def check_output(args,**kw):
  if shape=='changed-predecessor' and args==['git','cat-file','blob','32e703cf93dca6904773b7c8aed4bb7b657926de']:return b'{}'
  if args[:3]==['git','cat-file','blob']:return subprocess.check_output(args,cwd=repo)
  if args==['node','--version']:return 'v22.19.0\n'
  if args[:2]==['node','-p']:
   if 'sharp' in args[2]:return '0.35.5\n'
   if 'source-map-js' in args[2]:return '1.2.2\n'
  raise RuntimeError('Unexpected subprocess '+repr(args))
 env={'hashlib':hashlib,'json':json,'subprocess':types.SimpleNamespace(check_output=check_output),'root':root,'candidate':root,'base':base,'pathlib':pathlib,'re':re,'baseline':{'blobs':baseblobs},'current':{'blobs':blobs},'os':types.SimpleNamespace(environ={'SC071_EVIDENCE':str(evidence)})}
 try:
  exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-dependency-admission>','exec'),env);result={'accepted':True}
 except (RuntimeError,AssertionError,KeyError) as e:result={'accepted':False,'error':str(e)}
 # Exact semantic normalizer is independently executed on each mutation too,
 # ensuring refusal is not only an opaque pair-hash outcome.
 if 'qualify_ws_forge_successor' in env:
  try:env['qualify_ws_forge_successor'](root);result['normalizerAccepted']=True
  except (RuntimeError,AssertionError,KeyError) as e:result.update(normalizerAccepted=False,normalizerError=str(e))
 print(json.dumps(result))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python, workflow, change], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })) as {accepted: boolean; normalizerAccepted?: boolean}
  expect(observed.accepted).toBe(change === 'valid')
  if (change !== 'changed-base' && change !== 'wrong-installed-version') {
    expect(observed.normalizerAccepted).toBe(change === 'valid')
  }
})


// Execute the actual workflow dependency admission statements, before backend
// work, over committed package bytes and explicit installed-version fixtures.
it.each((['ediel-db01-current-native.yml', 'ediel-sc071-native.yml'] as const).flatMap(workflow =>
  (['valid', 'wrong-tuple', 'swc-version', 'wrong-integrity', 'wrong-resolved', 'extra-lock-field', 'root-lock-next', 'other-lock-change', 'extra-dependency', 'manifest-whitespace', 'eslint-config-next-change', 'mixed-pair', 'changed-base', 'wrong-installed-version', 'env-installed-version', 'forge-installed-version', 'joi-installed-version', 'undici-change', 'zod-change', 'core-installed-version', 'playwright-installed-version', 'wrong-browser-metadata', 'changed-predecessor'] as const)
    .map(change => [workflow, change] as const)))(
  'executes next 16.4.6 successor dependency admission %s and rejects unqualified %s', (workflow, change) => {
  const python = String.raw`import ast,copy,hashlib,json,pathlib,re,subprocess,sys,tempfile,textwrap,types
repo=pathlib.Path.cwd();packet=repo;workflow=sys.argv[1];shape=sys.argv[2]
path='.github/workflows/'+workflow
s=(packet/path).read_text();programs=[textwrap.dedent(x) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",s,re.S)]
isdb=workflow=='ediel-db01-current-native.yml';program=programs[0] if isdb else next(x for x in programs if 'sc071_candidate_dependency_inputs_unqualified' in x)
tree=ast.parse(program);nodes=[];active=False
for n in tree.body:
 if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id==('dependency_paths' if isdb else 'paths'):active=True
 if active:
  if isdb and isinstance(n,ast.For) and ast.unparse(n.iter)=='expected_sql_hashes.items()':break
  if not isdb and isinstance(n,ast.Expr) and 'dependency-inputs.json' in ast.unparse(n):break
  nodes.append(n)
frozen={p:(packet/p).read_bytes() for p in ('package.json','package-lock.json')}
a=json.loads(frozen['package.json']);b=json.loads(frozen['package-lock.json'])
if shape=='wrong-tuple':b['packages']['node_modules/next']['version']='16.4.5'
if shape=='swc-version':b['packages']['node_modules/@next/swc-linux-x64-gnu']['version']='16.4.5'
if shape=='wrong-integrity':b['packages']['node_modules/next']['integrity']='sha512-wrong'
if shape=='wrong-resolved':b['packages']['node_modules/@next/env']['resolved']='https://example.invalid/env-16.4.6.tgz'
if shape=='extra-lock-field':b['packages']['node_modules/next']['unexpected']=True
if shape=='root-lock-next':b['packages']['']['dependencies']['next']='16.4.5'
if shape=='other-lock-change':b['packages']['node_modules/@next/eslint-plugin-next']['integrity']='sha512-wrong'
if shape=='extra-dependency':a['dependencies']['unexpected']='1.0.0'
if shape=='eslint-config-next-change':a['devDependencies']['eslint-config-next']='16.4.6'
if shape=='mixed-pair':b=json.loads(subprocess.check_output(['git','show','577bba5073578a27747299371e01255c9533d6e8:package-lock.json'],cwd=repo))
if shape=='undici-change':a['overrides']['mailauth']['undici']='8.12.3'
if shape=='zod-change':a['dependencies']['zod']='4.6.8'
with tempfile.TemporaryDirectory(prefix='next-successor-admission-fixture-') as d:
 root=pathlib.Path(d);base=root/'base';base.mkdir();evidence=root/'evidence';evidence.mkdir()
 for p,v in [('package.json',a),('package-lock.json',b)]:
  # Positive uses actual committed bytes, mutations intentionally recompute identities.
  (root/p).write_bytes(frozen[p] if shape in ('valid','changed-base','wrong-installed-version') or (shape=='manifest-whitespace' and p=='package-lock.json') else frozen[p]+b'\n' if shape=='manifest-whitespace' else (json.dumps(v,indent=2)+'\n').encode())
  if isdb:
   oid={'package.json':'bf3a30b706a96bacf8dbcf158ed99ae405881689','package-lock.json':'0e19ad13ea476c169f63f0cb8f6c4d2164c13847'}[p]
   prior=subprocess.check_output(['git','show',oid],cwd=repo)
  else:
   revision=json.loads((repo/'quality/audits/ediel-masterplan-v2/sc071-revocation/export-feedback-inputs.json').read_text())['base_sha']
   prior=subprocess.check_output(['git','show',revision+':'+p],cwd=repo)
  (base/p).write_bytes(prior)
 def meta(data):return {'mode':'100644','git_blob_oid':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest(),'sha256':hashlib.sha256(data).hexdigest()}
 blobs={p:meta((root/p).read_bytes()) for p in ['package.json','package-lock.json']};baseblobs={p:meta((base/p).read_bytes()) for p in blobs}
 if shape=='changed-base':
  (base/'package.json').write_text('{}');baseblobs['package.json']=meta(b'{}')
 for name,version in {'source-map-js':'1.2.2','mailauth':'7.3.1','pdf-lib':'1.17.1','xlsx':'0.20.3','zod':'4.6.7','undici':'8.12.2','next':('16.4.2' if shape=='wrong-installed-version' else '16.4.6'),'@next/env':('16.4.2' if shape=='env-installed-version' else '16.4.6'),'ws':'8.23.1','node-forge':('1.4.2' if shape=='forge-installed-version' else '1.4.4'),'joi':('18.3.2' if shape=='joi-installed-version' else '18.3.1'),'@playwright/test':'1.62.1','playwright':('1.60.0' if shape=='playwright-installed-version' else '1.62.1'),'playwright-core':('1.60.0' if shape=='core-installed-version' else '1.62.1')}.items():
  p=root/'node_modules'/name/'package.json';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps({'version':version}))
 metadata=root/'node_modules/playwright-core/browsers.json'
 metadata.write_bytes((packet/'node_modules/playwright-core/browsers.json').read_bytes()+(b' ' if shape=='wrong-browser-metadata' else b''))
 def check_output(args,**kw):
  if shape=='changed-predecessor' and args==['git','cat-file','blob','d68a65447ea9c5ddf32e64914168be1fce2ca7e5']:return b'{}'
  if args[:3]==['git','cat-file','blob']:return subprocess.check_output(args,cwd=repo)
  if args==['node','--version']:return 'v22.19.0\n'
  if args[:2]==['node','-p']:
   if 'sharp' in args[2]:return '0.35.5\n'
   if 'source-map-js' in args[2]:return '1.2.2\n'
  raise RuntimeError('Unexpected subprocess '+repr(args))
 env={'hashlib':hashlib,'json':json,'subprocess':types.SimpleNamespace(check_output=check_output),'root':root,'candidate':root,'base':base,'pathlib':pathlib,'re':re,'baseline':{'blobs':baseblobs},'current':{'blobs':blobs},'os':types.SimpleNamespace(environ={'SC071_EVIDENCE':str(evidence)})}
 try:
  exec(compile(ast.Module(body=nodes,type_ignores=[]),'<actual-dependency-admission>','exec'),env);result={'accepted':True}
 except (RuntimeError,AssertionError,KeyError) as e:result={'accepted':False,'error':str(e)}
 # Exact semantic normalizer is independently executed on each mutation too,
 # ensuring refusal is not only an opaque pair-hash outcome.
 if 'qualify_next_successor' in env:
  try:env['qualify_next_successor'](root);result['normalizerAccepted']=True
  except (RuntimeError,AssertionError,KeyError) as e:result.update(normalizerAccepted=False,normalizerError=str(e))
 print(json.dumps(result))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python, workflow, change], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })) as {accepted: boolean; normalizerAccepted?: boolean}
  expect(observed.accepted).toBe(change === 'valid')
  if (change !== 'changed-base' && change !== 'wrong-installed-version') {
    expect(observed.normalizerAccepted).toBe(change === 'valid')
  }
})


it('fetches only the frozen dependency predecessor before SC071 qualification on a shallow checkout', () => {
  const python = String.raw`import hashlib,json,pathlib,re,shlex,subprocess,sys,tempfile
repo=pathlib.Path.cwd();workflow=(repo/'.github/workflows/ediel-sc071-native.yml').read_text()
fetches=re.findall(r'^          (git fetch --no-tags --depth=1 origin [0-9a-f]{40})$',workflow,re.M)
assert len(fetches)==5,'sc071_qualified_dependency_fetch_required'
assert workflow.index(fetches[0])<workflow.index('def qualify_mailauth_undici(') and workflow.index(fetches[1])<workflow.index('def qualify_forge_joi('),'sc071_dependency_fetch_after_qualification'
assert workflow.index(fetches[2])<workflow.index('def qualify_playwright_successor('),'sc071_successor_fetch_after_qualification'
assert fetches[3].endswith('baa20cb1292bce83bc8b13d1ce607ffaa162f29a') and workflow.index(fetches[3])<workflow.index('def qualify_ws_forge_successor('),'sc071_ws_forge_successor_fetch_after_qualification'
assert fetches[4].endswith('577bba5073578a27747299371e01255c9533d6e8') and workflow.index(fetches[4])<workflow.index('def qualify_next_successor('),'sc071_next_successor_fetch_after_qualification'
expected={'f7bb37021b03a953e86e09bd57551f95d3bd1d77':'360f2511a66f0d60fb697228b36cb7fead17e7872e9a5532894691ff7271f5fa','625ec084c3761d1faa348a43210024222320681c':'e025dae372c71bf915c0d707c28e70648be2900f219936751ad4dba96100a933','7f0baef1da8ff1aa410a40d0835346749281a506':'52af42e9b40c440622dd09ad15126968278ad121f9fa66451c2fac68783f0f38','a6e86ff9b2dff932b18afcd0963c3d3fae12de58':'d0501a03422daaa93721fc7813751eb5eee12a85ae85a6ff6902d48546d2edc4',
 '573c4d9650dac26a8ad62cf7f5dd3a2d7e83870f':'5e4efe56665e72e90c5ff5a300b9bf5e0dfa7f18871df7bae5983833f18a445c','566689dbc2a2dd33b553e10f6b3f567a3fcaf078':'92c0e55a7775b8e87e5a6eb02bbf908a9d6ddf7061cfad4b477d7f9f768e5a10',
 '32e703cf93dca6904773b7c8aed4bb7b657926de':'a8f30afe485b73844129489b6a7b52574b5d79eec20c9327dac02604571d48db',
 '0596caaa1266b9aff8b1248eabfdadcf3df17f35':'107c57005aef7d16ddda5b1c8af979ee60780a396ba6c2742f05166985f6c88b','d68a65447ea9c5ddf32e64914168be1fce2ca7e5':'c7b66d0fe45ca734064e6aba52fae4aff08b6ccdca7f72fd444cba49893c7d81'}
with tempfile.TemporaryDirectory(prefix='sc071-shallow-dependencies-') as d:
 root=pathlib.Path(d)
 def git(*args,check=True):return subprocess.run(['git',*args],cwd=root,check=check,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
 git('init','--quiet');git('remote','add','origin',repo.as_uri())
 head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip()
 git('fetch','--quiet','--no-tags','--depth=1','origin',head)
 # Keep the shallow tip reachable for negotiation, as in actions/checkout.
 git('update-ref','HEAD',head)
 assert git('rev-parse','--is-shallow-repository').stdout.strip()==b'true'
 assert git('rev-parse','HEAD').stdout.decode().strip()==head
 missing=[git('cat-file','blob',oid,check=False).returncode!=0 for oid in expected]
 assert all(missing),'sc071_shallow_negative_not_exercised'
 for fetch in fetches:git(*shlex.split(fetch)[1:])
 for oid,digest in expected.items():assert hashlib.sha256(git('cat-file','blob',oid).stdout).hexdigest()==digest,'sc071_fetched_dependency_identity_mismatch'
 print(json.dumps({'missingBefore':len(missing),'qualifiedAfter':len(expected)}))
`
  const observed = JSON.parse(execFileSync('python3', ['-c', python], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60_000,
  })) as {missingBefore: number; qualifiedAfter: number}
  expect(observed).toEqual({missingBefore: 9, qualifiedAfter: 9})
}, 65_000)

// Execute the separate writer-input guards without altering the historical
// 59-reader/35-BASE native contract or synthesizing native execution credit.
it.each((['freeze', 'qualification'] as const).flatMap(stage =>
  (['valid', 'missing', 'duplicate', 'extra', 'changed-input'] as const).map(change => [stage, change] as const)))(
  'executes separate current writer input guard %s for %s', (stage, change) => {
    const python = String.raw`import ast,json,pathlib,re,sys,textwrap
stage,change=sys.argv[1:];s=pathlib.Path('.github/workflows/ediel-db01-current-native.yml').read_text()
programs=[ast.parse(textwrap.dedent(x)) for x in re.findall(r"python3 - <<'PY'[^\n]*\n(.*?)\n          PY",s,re.S)]
initial=next(p for p in programs if any(isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='current_writer_inputs' for t in n.targets) for n in p.body))
declaration=next(n for n in initial.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='current_writer_inputs' for t in n.targets))
paths=ast.literal_eval(declaration.value)
assert len(paths)==6 and len(set(paths))==6
blobs={p:{'mode':'100644','git_blob_oid':'synthetic-input','sha256':'synthetic-hash'} for p in paths}
env={'current_writer_inputs':list(paths),'current':{'blobs':dict(blobs)},'required':[]}
if stage=='freeze':
 guard=next(n for n in initial.body if isinstance(n,ast.If) and 'len(current_writer_inputs)' in ast.unparse(n.test))
 if change=='missing':env['current_writer_inputs'].pop()
 if change=='duplicate':env['current_writer_inputs'][-1]=paths[0]
 if change=='extra':env['current_writer_inputs'].append('unqualified/extra.ts')
 if change=='changed-input':del env['current']['blobs'][paths[0]]
else:
 final=next(p for p in programs if any(isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='writer_paths' for t in n.targets) for n in p.body))
 declaration=next(n for n in final.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='writer_paths' for t in n.targets))
 assert ast.literal_eval(declaration.value)==paths
 env={'writer_paths':paths,'receipt':{'root_source':{'blobs':blobs}},'writer_sources':[{'path':p,**blobs[p]} for p in paths]}
 guard=next(n for n in final.body if isinstance(n,ast.If) and 'writer_sources' in ast.unparse(n.test))
 if change=='missing':env['writer_sources'].pop()
 if change=='duplicate':env['writer_sources'][-1]=env['writer_sources'][0]
 if change=='extra':env['writer_sources'].append({'path':'unqualified/extra.ts'})
 if change=='changed-input':env['writer_sources'][0]['sha256']='unqualified-source'
try:
 exec(compile(ast.Module(body=[guard],type_ignores=[]),'<actual-writer-source-guard>','exec'),env)
 admitted=True
except (RuntimeError,KeyError):admitted=False
print(json.dumps({'admitted':admitted,'writerInputs':len(paths)}))`
    const result = JSON.parse(execFileSync('python3', ['-c', python, stage, change], {cwd: root, encoding: 'utf8', timeout: 5000})) as {admitted: boolean; writerInputs: number}
    expect(result).toEqual({admitted: change === 'valid', writerInputs: 6})
  })
