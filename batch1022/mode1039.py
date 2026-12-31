from pathlib import Path as P
import hashlib
s=P("package_run.py").read_text()
assert hashlib.sha256(s.encode()).hexdigest().startswith('eff6b393')
def swap(a,b):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,b)
swap(r"(?m)^\s*\\\\',patch",r"(?m)^\s*\\',patch")
swap("pg_stat_statements.track=all","pg_stat_statements.track=top -c max_parallel_workers_per_gather=1 -c work_mem=3500kB")
swap("SET track_functions='all';SET ROLE service_role;","SET ROLE service_role;")
swap("        query('same schema for XML",'''        assert query('same settings', "select current_setting('pg_stat_statements.track'),current_setting('pg_stat_statements.track_planning'),current_setting('jit'),current_setting('track_functions'),current_setting('work_mem'),current_setting('max_parallel_workers_per_gather')")=='top|off|off|none|3500kB|1'
        query('same schema for XML''')
P('settings_run.py').write_text(s)
P('settings.sh').write_text(P('package.sh').read_text().replace('package_run.py','settings_run.py'))
