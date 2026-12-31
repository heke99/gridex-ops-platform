const root=process.cwd(), external='/tmp/gridex-bild536'
export default {cacheDir:root+'/tmp/cache',resolve:{alias:[{find:'@/lib/customers/dataTasks', replacement:root+'/lib/customers/dataTasks'},{find:'@',replacement:external}]},test:{pool:'threads',environment:'node',cache:false,maxWorkers:1}}
