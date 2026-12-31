import {createRequire} from 'node:module'
const load=createRequire('/tmp/gridex-bild536/package.json')
export default {
  plugins:[{name:'read-only-existing-packages',enforce:'pre',resolveId(id){
    if (['fast-xml-parser','xlsx'].includes(id))return load.resolve(id)
  }}],
  cacheDir:process.cwd()+'/tmp/cache',resolve:{alias:{'@':process.cwd()}},
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,testTimeout:30000}
}
