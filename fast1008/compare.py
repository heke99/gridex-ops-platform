"""Finite models for changed counting and SQL null propagation. No DB."""
from collections import Counter
import itertools as it
import json
from pathlib import Path
assert __debug__
def key(row):
    x=row.get('edielId')
    if x is None or isinstance(x,str): return x
    return json.dumps(x)
# Repeated ids across companies, roles and markets must be counted together.
rows=[{}, {'edielId':None}, {'edielId':''},{'edielId':'00123'}, {'edielId':123},
      {'edielId':'123','market':'GAS'}, {'edielId':'123','market':'EL','role':'other'},
      {'edielId':False}, {'edielId':'false'}, {'edielId':'null'}, {'edielId':' 123 '},
      {'edielId':'åäö'}]
total=0
for mask in range(1<<len(rows)):
    sample=[row for i,row in enumerate(rows) if mask>>i & 1]
    grouped=Counter(map(key,sample))
    for k in map(key,rows):
        previous=sum(k is not None and k==key(row) for row in sample)
        current=0 if k is None else grouped.get(k,0)
        assert current==previous
        total+=1
print('PASS claim_counts',total)
def conjunction(args):
    if False in args: return False
    if None in args: return None
    return True
# market, production, locked, unverified, held status. Nulls remain unknown.
total=0
for predicates in it.product([True,False,None], repeat=5):
    guard=conjunction(predicates) is True
    for extra in [(),(True,),(None,),(False,),(True,False),(False,None),(True,None)]:
        previous=any(conjunction(predicates+(entry,)) is True for entry in extra)
        assert previous==(guard and previous)
        total+=1
print('PASS retired route predicate',total)
print('Scope: Python model only. Execution, row locks, physical timings and ACLs require isolated PG.')
