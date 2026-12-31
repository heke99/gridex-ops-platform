from pathlib import Path as P
txt=P('create.py').read_text()
txt=txt.replace("AND to_jsonb(replace(declaration->>'orgNumber','-',''))=rec->'orgNumber'","""AND (to_jsonb(replace(declaration->>'orgNumber','-',''))=rec->'orgNumber'
    OR (declaration->'orgNumber'=rec->'orgNumber' AND rec#>'{raw,declaredOrgNumber}'=declaration->'orgNumber'))
  AND (rec#>'{raw,declaredOrgNumber}' IS NULL OR rec#>'{raw,declaredOrgNumber}'=declaration->'orgNumber')""")
P('new.py').write_text(txt)
exec(txt)
driver=driver.replace("  query('model',seed())","""  for file,expected in [('load','52b7e3f240026fbce33e782bed13151f350d8d415d8408573ed083241fa4271a'),('aliases','f4cf1ab29376f76362ad26c19640c5b81468a78259e5df8dc1f49d951d783aa7')]:
   f=(area.parent/'identity1006'/(file+'.sql')).read_bytes()
   assert sha(f)==expected
   log(file,query('identity-tests',f.decode()))
  query('model',seed())""")
driver=driver.replace("  query('stats-reset'", """  retired=(area.parent/'fast1008/retired.sql').read_bytes()
  assert sha(retired)=='ab498a9f4159fcd7e95bdcfbf831f9d7cd0af5b0010cb6a89fefc88e368d6dc8'
  query('retired',retired.decode())
  query('stats-reset'""")
driver=driver.replace("  assert final==reference","""  assert final==reference""")
P('bench2.py').write_text(driver)
