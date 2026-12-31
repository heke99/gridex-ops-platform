"""Small offline checks only. Test headers are bytes in memory, never saved to Git."""
import importlib.util
import unittest
from unittest.mock import patch
from pathlib import Path
spec=importlib.util.spec_from_file_location('verify',Path(__file__).with_name('verify.py'))
v=importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
repo=v.HERE.parent/'issuer973'
def header(tree,*parents):
 return ('tree '+tree+'\n'+''.join('parent '+x+'\n' for x in parents)+'author test\n\nmessage').encode()
class Test(unittest.TestCase):
 def test_header(self):
  v.check_merge(header(v.TREE,v.MAIN,v.PR))
  for doc in (header(v.TREE,v.PR,v.MAIN),header(v.TREE,v.MAIN),header(v.TREE,v.PR),header(v.TREE),
     header(v.TREE,v.MAIN,v.PR,v.BASE), header(v.TREE,v.STAGE,v.PR),header(v.TREE,v.MAIN,v.STAGE),
     header('f'*40,v.MAIN,v.PR),header(v.TREE,v.MAIN,v.PR).replace(b'\n\n',b'\n'),
     header(v.TREE,v.MAIN,v.PR).replace(b'author',b'tree x\nauthor')):
   with self.subTest(data=doc):
    with self.assertRaises(ValueError):v.check_merge(doc)
 def test_immutable_objects(self):
  for bad in (v.TREE,v.MAIN,v.PR,v.BASE,v.STAGE,v.PR[:12],'main','','HEAD','-'*40):
   with self.subTest(oid=bad):
    with self.assertRaises(ValueError):v.check_merger(repo,bad,False)
 def test_origin_ref(self):
  with patch.object(v,'git',return_value=v.MAIN.encode()+b'\n'):
   v.check_ref(repo,v.MAIN)
   with self.assertRaises(ValueError):v.check_ref(repo,v.PR)
 def test_body(self):
  schema=b'CREATE FUNCTION gridex.a()\n    AS $txt$\n SELECT 1;\n$txt$;'
  sig='gridex.a()'
  self.assertEqual(v.body(schema,sig),v.digest(b'\n SELECT 1;\n'))
  self.assertNotEqual(v.body(schema.replace(b'1',b'2'),sig),v.body(schema,sig))
  for bad in (schema+schema,b'',schema[:-1],schema[:-8]):
   with self.assertRaises(ValueError):v.body(bad,sig)
 def test_pins(self):
  for key in v.files:
   with patch.object(Path,'read_bytes',return_value=b'wrong'):
    with self.assertRaises(ValueError):v.evidence(key)
 def test_actual_plan(self):
  info=v.check_plan(repo)
  self.assertEqual(info['added_vs_main'],27)
  self.assertEqual(info['verified_migrations'],29)
  self.assertEqual(info['function_pairs'],5)
if __name__=='__main__':unittest.main(verbosity=2)
