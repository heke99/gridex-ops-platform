"""Insert the second XML hook into source text in memory only, never start a DB."""
from pathlib import Path
import hashlib
assert __debug__
digest='4832c5c0d3200101fcb4a39ae8c686095ceb9cd85c1ebc0ba3a0b42f96a6e86a'
path=Path(__file__).resolve().with_name('previous.py')
assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
compile(path.read_bytes(),str(path),'exec')
def attach(src):
    marker='        assert not failed,failed\n'
    assert src.count(marker)==1 and 'previous1028/previous.py' not in src
    assert src.index("        db='case_negative'")<src.rindex("        assert query('connected receipt',audit)=='1'")<src.index(marker)
    insert="""        previous_file=j/'previous1028/previous.py'
        previous_scope={}
        exec(compile(pin(previous_file,'"""+digest+"""'),str(previous_file),'exec'),previous_scope)
        previous_scope['previous'](locals())
"""
    result=src.replace(marker,insert+marker)
    assert result.replace(insert,'')==src
    compile(result,'with_previous_xml','exec')
    return result
if __name__=='__main__':
    original=(path.parent.parent/'batch1022/hooks.py').read_bytes()
    assert hashlib.sha256(original).hexdigest()=='9436b5d7c6ea60a4b78aa985bec2c1faccd3db0c4570ee588aa4ac61d0fa6657'
    print('PASS parse-only combined hooks',hashlib.sha256(attach(original.decode()).encode()).hexdigest())
