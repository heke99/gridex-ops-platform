import path from 'node:path'
const root=process.cwd(), original=path.resolve(root,'../saknade644-TR3KdIQz/b')
export default {
  plugins:[{name:'read-only-existing-packages',enforce:'pre',resolveId(id,from){
    if (from===root+'/lib/metering/missingValues/escalation.ts' && id.startsWith('../'))
      return path.resolve(original,'lib/metering/missingValues',id)+'.ts'
  }}],
  cacheDir:root+'/tmp/cache',resolve:{alias:{'@':original}},
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,testTimeout:10000}
}
