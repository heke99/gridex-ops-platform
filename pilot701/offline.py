# Prevent IP sockets in our private test and all child processes. Browser uses anonymous pipes.
import ctypes as C,os,errno,socket,sys
def c(name,out,*args):
 fn=getattr(sec,name);fn.argtypes=args;fn.restype=out;return fn
sec=C.CDLL("libseccomp.so.2")
class ArgCmp(C.Structure):
 _fields_=[("arg",C.c_uint),("op",C.c_uint),("datum_a",C.c_uint64),("datum_b",C.c_uint64)]
I=C.c_int;P=C.c_void_p;U=C.c_uint
ctx=c("seccomp_init",P,U)(0x7fff0000)
nr=c("seccomp_syscall_resolve_name",I,C.c_char_p)(b"socket")
if not ctx or nr<0:sys.exit(1)
add=c("seccomp_rule_add_array",I,P,U,I,U,C.POINTER(ArgCmp))
# Only allow AF_UNIX sockets.
if add(ctx,0x50000|errno.EPERM,nr,1,C.byref(ArgCmp(0,1,socket.AF_UNIX,0))):sys.exit(2)
if c("seccomp_load",I,P)(ctx):sys.exit(3)
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:sys.exit(4)
print('Private transport: IP sockets disabled, AF_UNIX and anonymous pipes only', flush=True)
os.execvp(sys.argv[1],sys.argv[1:])
