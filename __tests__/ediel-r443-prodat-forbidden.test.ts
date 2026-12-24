import { validateProdatRegisterPayload } from '@/lib/ediel/rulebook/prodatRegisterPolicy'
import { mottagningskrav } from '@/lib/ediel/prodat/mottagning/registerregler'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'
import { expect, it } from 'vitest'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { characteristic, input, line, raw, type Parts } from './fixtures/prodat-register'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { bindReceivedProdatIgnoredFields } from '@/lib/ediel/core/receivedProdatIgnoredFieldBinding'
import { type ProdatIgnoredField, fieldRulePresent, validateFieldMatrixPayload } from '@/lib/ediel/rulebook/fieldMatrix'
import { head, source } from './fixtures/prodat-identity'
import { closureFixture, CLOSURE_OBJECT } from './helpers/closureWireFixtures'
import { readClosureSourceWire } from '@/lib/ediel/sources/closureSourceWire'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'
import { validateProdatInvoicee } from '@/lib/ediel/rulebook/prodatInvoiceePolicy'

// Independent X cells from R44.3 bas/falt.jsonl, SHA-256
// 46c344d388efb11cda00041f4700fdb9270c7edd53cb641c63ed9bba117874a7
const cells = [
  [
    'P26',
    'Z01L',
    'DDQ',
    '315 258 211 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 325 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z01LK',
    'DDQ',
    '315 258 211 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 325 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z02L',
    'DDQ',
    '315 258 210 211 302 321 216 212 508 326 327 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z02LK',
    'DDQ',
    '315 258 210 211 302 321 216 212 508 326 327 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z03L',
    'DDQ',
    '258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325 240 320',
  ],
  [
    'P26',
    'Z03LK',
    'DDQ',
    '258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325 240 320',
  ],
  [
    'P26',
    'Z03C',
    'DDQ',
    '258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325 240 320',
  ],
  ['P26', 'Z04L', 'DDQ', '315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325 240 320'],
  ['P26', 'Z04LK', 'DDQ', '315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325 240 320'],
  ['P26', 'Z04C', 'DDQ', '315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325 240 320'],
  ['P26', 'Z04A', 'DDQ', '315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325 240 320'],
  ['P26', 'Z04D', 'DDQ', '315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 261 325 240 320'],
  [
    'P26',
    'Z05L',
    'DDQ',
    '315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325 240 320',
  ],
  [
    'P26',
    'Z05LK',
    'DDQ',
    '315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 513 322 323 324 225 319 261 325 240 320',
  ],
  [
    'P26',
    'Z05C',
    'DDQ',
    '315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325 240 320',
  ],
  ['P26', 'Z06E', 'DDQ', '315 302 321 212 326 327 215 219 506 513 322 323 324 225 319 261 325 240 320'],
  [
    'P26',
    'Z06F',
    'DDQ',
    '315 302 321 212 249 326 327 215 219 506 310 513 322 323 324 225 319 261 325 UD 227 228 229 231 232 316 240 320',
  ],
  [
    'P26',
    'Z06G',
    'DDQ',
    '315 302 321 212 249 326 327 215 219 506 310 513 322 323 324 225 319 261 325 UD 227 228 229 231 232 316 240 320',
  ],
  [
    'P26',
    'Z08H',
    'DDQ',
    '315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325 240 320',
  ],
  [
    'P26',
    'Z08LK',
    'DDQ',
    '315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325 240 320',
  ],
  [
    'P26',
    'Z09B',
    'DDQ',
    '315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 240 320',
  ],
  [
    'P26',
    'Z09D',
    'DDQ',
    '315 258 302 321 216 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 240 320',
  ],
  [
    'P26',
    'Z09E',
    'DDQ',
    '315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 513 322 323 324 224 225 308 319 261 325 IT 233 234 235 236 237 240 320',
  ],
  [
    'P26',
    'Z09F',
    'DDQ',
    '315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 240 320',
  ],
  [
    'P26',
    'Z09G',
    'DDQ',
    '315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 240 320',
  ],
  [
    'P26',
    'Z10M',
    'DDQ',
    '315 211 302 321 212 249 326 327 306 307 220 506 310 513 322 323 324 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 240 320',
  ],
  [
    'P26',
    'Z13V',
    'DGI',
    '315 209 258 210 211 216 212 249 508 326 327 303 213 214 215 218 219 306 307 220 259 254 242 310 322 324 224 225 308 260 319 325 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z13VH',
    'DGI',
    '315 209 258 210 211 216 212 249 508 326 327 303 213 214 215 218 219 306 307 220 259 254 242 310 322 324 224 225 308 260 319 325 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z14V',
    'DGI',
    '315 258 210 211 216 212 249 327 303 213 214 215 218 219 306 307 220 259 254 242 310 324 224 225 308 319 261 229 231 232 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z14VH',
    'DGI',
    '315 258 210 211 216 212 249 327 303 213 214 215 218 219 306 307 220 259 254 242 310 324 224 225 308 319 261 229 231 232 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z14N',
    'DGI',
    '315 209 258 210 211 302 321 216 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 324 224 225 308 260 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z15V',
    'DGI',
    '315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z15VH',
    'DGI',
    '315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z15C',
    'DGI',
    '315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z18V',
    'DGI',
    '315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262 240 320',
  ],
  [
    'P26',
    'Z03-Z25',
    'DDQ',
    '258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325 240 320',
  ],
  ['P26', 'Z04-Z25', 'DDQ', '315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325 240 320'],
  [
    'P26',
    'Z05-Z25',
    'DDQ',
    '315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325 240 320',
  ],
  [
    'P27',
    'Z01L',
    'DDQ',
    '240 320 315 258 211 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 325 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z01LK',
    'DDQ',
    '240 320 315 258 211 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 325 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z02L',
    'DDQ',
    '240 320 315 258 210 211 302 321 216 212 508 326 327 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z02LK',
    'DDQ',
    '240 320 315 258 210 211 302 321 216 212 508 326 327 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z03L',
    'DDQ',
    '240 320 258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325',
  ],
  [
    'P27',
    'Z03LK',
    'DDQ',
    '240 320 258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325',
  ],
  [
    'P27',
    'Z03C',
    'DDQ',
    '240 320 258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325',
  ],
  ['P27', 'Z04L', 'DDQ', '240 320 315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325'],
  ['P27', 'Z04LK', 'DDQ', '240 320 315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325'],
  ['P27', 'Z04C', 'DDQ', '240 320 315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325'],
  ['P27', 'Z04A', 'DDQ', '240 320 315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325'],
  ['P27', 'Z04D', 'DDQ', '240 320 315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 261 325'],
  [
    'P27',
    'Z05L',
    'DDQ',
    '240 320 315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325',
  ],
  [
    'P27',
    'Z05LK',
    'DDQ',
    '240 320 315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 513 322 323 324 225 319 261 325',
  ],
  [
    'P27',
    'Z05C',
    'DDQ',
    '240 320 315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325',
  ],
  ['P27', 'Z06E', 'DDQ', '240 320 315 302 321 212 326 327 215 219 506 513 322 323 324 225 319 261 325'],
  [
    'P27',
    'Z06F',
    'DDQ',
    '240 320 315 302 321 212 249 326 327 215 219 506 310 513 322 323 324 225 319 261 325 UD 227 228 229 231 232 316',
  ],
  [
    'P27',
    'Z06G',
    'DDQ',
    '240 320 315 302 321 212 249 326 327 215 219 506 310 513 322 323 324 225 319 261 325 UD 227 228 229 231 232 316',
  ],
  [
    'P27',
    'Z08H',
    'DDQ',
    '240 320 315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325',
  ],
  [
    'P27',
    'Z08LK',
    'DDQ',
    '240 320 315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325',
  ],
  [
    'P27',
    'Z09B',
    'DDQ',
    '240 320 315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318',
  ],
  [
    'P27',
    'Z09D',
    'DDQ',
    '240 320 315 258 302 321 216 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318',
  ],
  [
    'P27',
    'Z09E',
    'DDQ',
    '240 320 315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 513 322 323 324 224 225 308 319 261 325 IT 233 234 235 236 237',
  ],
  [
    'P27',
    'Z09F',
    'DDQ',
    '240 320 315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318',
  ],
  [
    'P27',
    'Z09G',
    'DDQ',
    '240 320 315 258 210 211 302 321 212 249 508 326 327 303 213 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318',
  ],
  [
    'P27',
    'Z10M',
    'DDQ',
    '240 320 315 211 302 321 212 249 326 327 306 307 220 506 310 513 322 323 324 308 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318',
  ],
  [
    'P27',
    'Z13V',
    'DGI',
    '240 320 315 209 258 210 211 216 212 249 508 326 327 303 213 214 215 218 219 306 307 220 259 254 242 310 322 324 224 225 308 260 319 325 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z13VH',
    'DGI',
    '240 320 315 209 258 210 211 216 212 249 508 326 327 303 213 214 215 218 219 306 307 220 259 254 242 310 322 324 224 225 308 260 319 325 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z14V',
    'DGI',
    '240 320 315 258 210 211 216 212 249 327 303 213 214 215 218 219 306 307 220 259 254 242 310 324 224 225 308 319 261 229 231 232 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z14VH',
    'DGI',
    '240 320 315 258 210 211 216 212 249 327 303 213 214 215 218 219 306 307 220 259 254 242 310 324 224 225 308 319 261 229 231 232 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z14N',
    'DGI',
    '240 320 315 209 258 210 211 302 321 216 212 249 508 326 327 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 324 224 225 308 260 319 261 325 UD 227 228 229 231 232 316 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z15V',
    'DGI',
    '240 320 315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z15VH',
    'DGI',
    '240 320 315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z15C',
    'DGI',
    '240 320 315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z18V',
    'DGI',
    '240 320 315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z03-Z25',
    'DDQ',
    '240 320 258 211 302 321 216 212 508 326 327 214 215 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 224 225 319 325',
  ],
  ['P27', 'Z04-Z25', 'DDQ', '240 320 315 211 321 216 326 327 215 219 506 310 513 322 323 324 225 308 319 261 325'],
  [
    'P27',
    'Z05-Z25',
    'DDQ',
    '240 320 315 258 210 302 321 216 212 508 326 327 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 324 225 319 261 325',
  ],
  [
    'P27',
    'Z13S',
    'DGI',
    '240 320 315 209 258 210 211 216 212 249 508 326 327 303 213 214 215 218 219 306 307 220 259 254 242 310 322 324 224 225 308 260 319 325 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z14S',
    'DGI',
    '240 320 315 258 210 211 216 212 249 327 303 213 214 215 218 219 306 307 220 259 254 242 310 324 224 225 308 319 261 229 231 232 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z15S',
    'DGI',
    '240 320 315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
  [
    'P27',
    'Z18S',
    'DGI',
    '240 320 315 258 210 211 302 321 216 212 249 508 303 213 214 215 217 218 219 306 307 220 222 259 254 242 506 310 513 322 323 224 225 308 319 261 229 231 232 IT 233 234 235 236 237 IV 250 251 252 253 317 318 262',
  ],
] as const

const dtm: Record<string, string> = {
  210: '92',
  211: '93',
  212: '51',
  216: '157',
  249: '329',
  302: '90',
  321: '91',
  326: '693',
  327: '164',
  508: '354',
}
const rff: Record<string, string> = {
  224: 'MG',
  225: 'Z02',
  240: 'Z06',
  260: 'Z05',
  261: 'ANJ',
  308: 'VC',
  319: 'Z07',
  320: 'Z08',
  325: 'Z09',
}
const cav: Record<string, string> = {
  214: 'Z02',
  215: 'Z03',
  217: 'Z04',
  218: 'Z05',
  219: 'Z06',
  220: 'Z09',
  222: 'Z12',
  242: 'Z14',
  254: 'Z15',
  259: 'Z16',
  306: 'Z07',
  307: 'Z08',
  310: 'Z17',
  322: 'Z23',
  323: 'Z24',
  324: 'Z25',
  506: 'Z14',
  513: 'Z22',
}
const nad: Record<string, string> = {
  227: 'UD2',
  228: 'UD4',
  229: 'UD5',
  231: 'UD8',
  232: 'UD6',
  316: 'UD9',
  233: 'IT2',
  234: 'IT5',
  235: 'IT8',
  236: 'IT6',
  237: 'IT9',
  250: 'IV2',
  251: 'IV4',
  252: 'IV5',
  253: 'IV8',
  317: 'IV6',
  318: 'IV9',
  262: 'Z022',
}
const group: Record<string, string> = { UD: 'END_USER_GROUP', IT: 'INSTALLATION_GROUP', IV: 'INVOICEE_GROUP' }
const reason: Record<string, string> = {
  L: 'Z22',
  LK: 'Z23',
  C: 'Z24',
  H: 'Z25',
  A: 'Z26',
  D: 'Z70',
  B: 'Z27',
  E: 'E34',
  F: 'E64',
  G: 'E32',
  M: 'E58',
  N: 'Z96',
  V: 'S17',
  VH: 'S18',
  S: 'S19',
}

function body(field: string, tx: string, add: boolean, noPoint: boolean): Parts[] {
  const segments = head()
  if (field === '315' && add) segments.splice(1, 0, ['RFF', ['XA', 'REF']])
  segments.push(
    noPoint && !(field === '209' && add)
      ? field === '258' && add
        ? ['LIN', '1', '', '', ['1', '1']]
        : ['LIN', '1']
      : line('1', '735123456789012345', field === '258' && add ? '1' : undefined, '9'),
  )
  if (add && dtm[field])
    segments.push([
      'DTM',
      field === '249'
        ? ['329', '19900101', '102']
        : field === '508'
          ? ['354', '15', '806']
          : [dtm[field], '202710010000', '203'],
    ])
  if (add && field === '303') segments.push(['FTX', 'ACB', '', '', 'TEXT'])
  if (add && field === '213') segments.push(['QTY', ['31', '1', 'KWH']])
  segments.push(...characteristic('Z13', tx))
  if (add && cav[field])
    segments.push(
      ...characteristic(
        cav[field],
        field === '506' ? '8716867000030' : field === '513' ? 'E19' : '1',
        field === '506' ? 4 : ['214', '215', '218', '219', '222', '242', '259'].includes(field) ? 3 : 0,
      ),
    )
  if (add && rff[field]) segments.push(['RFF', [rff[field], 'REF']])
  if (add && group[field]) segments.push(['NAD', field])
  if (nad[field] && add) {
    const pos = Number(nad[field].slice(-1))
    const party = ['NAD', nad[field].slice(0, -1)]
    if (add) {
      while (party.length < pos) party.push('')
      party.push(pos === 9 ? 'SE' : pos === 8 ? '11122' : 'VALUE')
    }
    segments.push(party)
  }
  return segments
}

function z05Fixture(tx: string, newer: boolean) {
  const { wire, scope } = closureFixture({ reason: tx, minute: newer ? '202705010000' : '202610150000' })
  const baseline = wire.replace('NET-1', 'NET').replace('CUSTOMER-1::89', '199001011234:SE2:260')
    .replace('E2SE6A', newer ? 'E2SE7A' : 'E2SE6A')
    .replace('20260917', newer ? '20270415' : '20260917')
    .replace('260917:', newer ? '270415:' : '260917:')
  return { baseline, extra: baseline.replace(":::9'", ":::9+1:1'"), scope }
}

for (const [edition, variant, role, fields] of cells) {
  const code = variant.slice(0, 3)
  const inbound = ['Z02', 'Z04', 'Z05', 'Z06', 'Z10', 'Z14', 'Z15'].includes(code)
  const subtype = variant.slice(3).replace('-Z25', 'H')
  const applicationReference = '23-' + role + '-PRODAT'
  const newer = edition === 'P27'
  const referenceDate = newer ? '2027-04-15' : '2026-09-17'
  // Eight P27 gas exclusions in S19 retain the original FK-PF identifier.
  const prefix = (field: string) =>
    newer && !(subtype === 'S' && ['240', '320'].includes(field)) ? 'FK-P27-PF-' : 'FK-PF-'
  it.for(
    fields
      .split(' ')
      .map((field) => ({ field, id: prefix(field) + variant + '-' + (group[field] ? 'NAD-' : '') + field })),
  )('$id', ({ field }, { task }) => {
    const resolve = (incoming = false) =>
      resolveCanonicalEdielPolicy({
        family: 'PRODAT',
        messageCode: code,
        subtypeOrReasonCode: subtype,
        direction: incoming ? 'inbound' : 'outbound',
        referenceDate,
        mode: incoming ? 'parse' : 'catalog_evidence',
        // Synthetic bilateral capability for the parse fixture only.
        bilateralCapabilityVerified: incoming,
        applicationReference,
      })
    // S19 is held without activation evidence. Exercise only the dated field layer for these cells.
    const sharing = subtype === 'S'
    if (sharing) expect(resolve).toThrow('ediel_energy_sharing_activation_held')
    const policy = sharing ? null : resolve()
    const target = group[field] ?? field
    const receiveOnly =
      inbound &&
      !sharing &&
      ((code === 'Z05' && field === '240') ||
        (code === 'Z06' && field === '249') ||
        (newer && ['Z04', 'Z06', 'Z10'].includes(code) && ['240', '320'].includes(field)))
    const received = inbound && !sharing ? resolve(true) : null
    const z05Sequence = code === 'Z05' && field === '258'
    const buildWire = (add: boolean) => {
      if (z05Sequence) return z05Fixture(reason[subtype], newer)[add ? 'extra' : 'baseline']
      return raw(body(field, reason[subtype], add, fields.split(' ').includes('209')), code)
        .replace('23-DDQ-PRODAT', applicationReference)
        .replace('E2SE6A', newer ? 'E2SE7A' : 'E2SE6A')
        .replaceAll('20260917', referenceDate.replaceAll('-', ''))
        .replace('260917:', newer ? '270415:' : '260917:')
    }
    if (sharing && inbound) {
      // P27 p121. Isolate receipt below the activation gate.
      expect(() => resolve(true)).toThrow('ediel_energy_sharing_activation_held')
      const rules = canonicalProdat26AFieldRules(code, { at: referenceDate, variant })
      const at = referenceDate + 'T12:00:00+01:00'
      const ignoreradeExtraFalt = [...mottagningskrav({ code, subtype, at }).extraIgnoreras]
      const descriptor = rules.find((r) => r.fieldNumber === target)
      expect(descriptor?.requirement).toBe('forbidden')
      const probe = (add: boolean) => {
        const payload = buildWire(add)
        const wire = input(payload, code)
        const ignored: ProdatIgnoredField[] = []
        const findings = validateFieldMatrixPayload(
          {
            ...wire,
            applicationReference,
            direction: 'inbound',
            mode: 'parse',
            bedomningstid: at,
            ignoreradeExtraFalt,
            onIgnoredField: (f) => ignored.push(f),
          },
          rules,
        )
        const hits = ignored.filter((f) => f.fieldNumber === target)
        const errors = findings.filter((i) => i.blocking).map((i) => i.code + '@' + i.fieldPath)
        return { payload, hits, errors, present: fieldRulePresent(descriptor!, wire) }
      }
      const baseline = probe(false),
        extra = probe(true)
      Object.assign(task.meta, { target, errors: extra.errors, baseline: baseline.errors, hits: extra.hits })
      expect(baseline.present).toBe(false)
      expect(baseline.hits).toEqual([])
      expect(extra.present).toBe(true)
      expect(extra.hits).toHaveLength(1)
      expect(extra.hits[0].occurrence).toMatchObject({
        messageReference: 'M',
        ...(field === '315' ? { scope: 'header' } : { lineIndex: 0 }),
      })
      expect(bindReceivedProdatIgnoredFields(extra.hits, extra.payload)).toEqual(extra.hits)
      expect(bindReceivedProdatIgnoredFields(extra.hits, baseline.payload)).toBeNull()
      const previous = [...baseline.errors]
      for (const error of extra.errors) {
        const index = previous.indexOf(error)
        expect(index, error).toBeGreaterThanOrEqual(0)
        previous.splice(index, 1)
      }
    }
    const ignored: ProdatIgnoredField[] = []
    const check = (add: boolean, incoming = false) => {
      const payload = buildWire(add)
      const wire = input(payload, code)
      if ((incoming && receiveOnly) || (!incoming && nad[field])) {
        const descriptor = canonicalProdat26AFieldRules(code, {
          at: referenceDate,
          variant: newer ? variant : undefined,
        }).find((r) => r.fieldNumber === field)
        expect(descriptor).toBeDefined()
        expect(fieldRulePresent({ ...descriptor!, requirement: 'forbidden' }, wire)).toBe(add)
      }
      if (incoming && received)
        return validateCanonicalPolicyFields({
          policy: received,
          onIgnoredField: z05Sequence ? (entry) => ignored.push(entry) : undefined,
          rawPayload: payload,
          rawSegments: wire.rawSegments,
          una: wire.una,
        })
          .filter((i) => i.blocking)
          .map((i) => i.code + '@' + i.fieldPath)
      const findings = policy
        ? validateCanonicalPolicyFields({ policy, rawPayload: payload, rawSegments: wire.rawSegments, una: wire.una })
        : validateFieldMatrixPayload(
            { ...wire, direction: 'outbound', mode: 'send' },
            canonicalProdat26AFieldRules(code, { at: referenceDate, variant: newer ? variant : undefined }),
          )
      return findings
        .filter((i) => i.blocking)
        .map((i) => {
          const fieldNumber = i.prodatDiagnostic?.kind === 'field' ? i.prodatDiagnostic.fieldNumber : undefined
          if (
            fieldNumber === target &&
            ['FIELD_MATRIX_FORBIDDEN_FIELD_PRESENT', 'PRODAT_DEATH_STATUS_FORBIDDEN'].includes(i.code)
          )
            return i.code
          const qualifier = nad[field]?.slice(0, -1)
          if (
            qualifier &&
            fields.split(' ').includes(qualifier) &&
            i.fieldPath === 'NAD+' + qualifier &&
            ((qualifier === 'UD' && i.code === 'PRODAT_DEPENDENT_END_USER_FORBIDDEN') ||
              (qualifier === 'IV' && i.code === 'PRODAT_INVOICEE_FORBIDDEN'))
          )
            return i.code
          if (
            group[field] &&
            i.fieldPath === 'NAD+' + field &&
            [
              'FIELD_MATRIX_FORBIDDEN_FIELD_PRESENT',
              'PRODAT_INVOICEE_FORBIDDEN',
              'PRODAT_DEPENDENT_END_USER_FORBIDDEN',
            ].includes(i.code)
          )
            return i.code
          if (
            ['240', '320'].includes(field) &&
            i.code === 'PRODAT_GAS_' + field + '_FORBIDDEN' &&
            i.fieldPath === 'RFF+' + rff[field]
          )
            return i.code
          if (
            field === '303' &&
            i.code === 'PRODAT_FTX_SEND_CONFORMANCE' &&
            i.fieldPath === 'SG8/FTX[ACB]/C108' &&
            i.description?.includes('field_unused_for_function')
          )
            return i.code
          if (
            dtm[field] &&
            i.fieldPath === 'DTM+' + dtm[field] &&
            ['PRODAT_DATE_EVENT_FORBIDDEN', 'PRODAT_REPORTING_FORBIDDEN'].includes(i.code)
          )
            return i.code
          if (field === '323' && i.fieldPath === 'CCI++Z24/CAV' && i.code === 'PRODAT_REPORTING_FORBIDDEN')
            return i.code
          return null
        })
        .filter(Boolean)
    }
    if (received) {
      const baseline = check(false, true)
      Object.assign(task.meta, { inboundBaseline: [...baseline] })
      if (z05Sequence) {
        expect(baseline).toEqual([])
        expect(ignored.filter((f) => f.fieldNumber === '258')).toEqual([])
      }
      const extra = check(true, true).filter((finding) => {
        const index = baseline.indexOf(finding)
        if (index < 0) return true
        baseline.splice(index, 1)
        return false
      })
      expect(extra, JSON.stringify(extra)).toEqual([])
      if (z05Sequence) {
        const hits = ignored.filter((entry) => entry.fieldNumber === '258')
        Object.assign(task.meta, { hits })
        expect(hits).toHaveLength(1)
        expect(hits[0].occurrence).toMatchObject({
          scope: 'register', lineIndex: 0, messageReference: 'M', objectId: CLOSURE_OBJECT, lineItemReference: 'CLOSE-CASE',
        })
        expect(bindReceivedProdatIgnoredFields(hits, buildWire(true))).toEqual(hits)
        expect(bindReceivedProdatIgnoredFields(hits, buildWire(false))).toBeNull()
        const wire = input(buildWire(true), code)
        expect(validateProdatRegisterPayload({ ...wire, direction: 'inbound' })).toEqual([])
        for (const direction of ['outbound', undefined] as const) {
          expect(validateProdatRegisterPayload({ ...wire, direction })).toContainEqual(
            expect.objectContaining({ code: 'FIELD_MATRIX_FORBIDDEN_FIELD_PRESENT', blocking: true, fieldPath: 'LIN' }),
          )
        }
      }
      if (receiveOnly) return
    }
    expect(check(false)).toEqual([])
    const outgoing = check(true)
    Object.assign(task.meta, { outgoing })
    if (z05Sequence) expect(outgoing).toEqual(['FIELD_MATRIX_FORBIDDEN_FIELD_PRESENT'])
    expect(outgoing.length).toBeGreaterThan(0)
  })
}

it('Z14V C829 alone cannot trigger a negative APERAK', () => {
  const decide = (extra: boolean) => {
    const body = permissionAckObject('Z14', 'S17', 'A74', null)
    const parts: Parts[] = body.map((part) => (extra && part[0] === 'LIN' ? [...part, ['1', '1']] : part))
    return resolveCanonicalRuntimeDecision(permissionAckMessage('Z14', 'S17', 'A74', null, undefined, parts))
  }
  expect(decide(false).applicationDecision).toBe('accepted')
  const result = decide(true)
  expect(result.syntaxDecision).toBe('accepted')
  expect(result.responsePlan.filter((item) => item.family === 'APERAK' && item.outcome === 'negative')).toEqual([])
  expect(result.prodatIgnoredFields).toEqual([
    expect.objectContaining({
      fieldNumber: '258',
      occurrence: expect.objectContaining({ lineIndex: 0, objectId: '735123456789012345' }),
    }),
  ])
  // FK-PF-Z14V-258, FK-PF-Z14V-323: the ignored C829 says nothing about the reporting purpose, so the sender is answered.
  expect(result.applicationDecision).toBe('accepted')
  expect(result.issues).toEqual([])
  expect(result.responsePlan.find((item) => item.family === 'APERAK')).toMatchObject({ outcome: 'positive' })
})

it.each(['Z02', 'Z05', 'Z14', 'Z15'])('%s keeps malformed C829 and repeated object errors', (code) => {
  const id = '735123456789012345'
  const validate = (parts: Parts[]) => {
    const wire = input(raw([...head(), ...parts], code), code)
    const incoming = { ...wire, direction: 'inbound' as const }
    const structure = (issues: ReturnType<typeof validateFieldMatrixPayload>) =>
      issues
        .filter((issue) => issue.blocking && issue.code === 'PRODAT_REGISTER_STRUCTURE_INVALID')
        .map((issue) => issue.description)
    const matrix = structure(validateFieldMatrixPayload(incoming, canonicalProdat26AFieldRules(code)))
    expect(structure(validateProdatRegisterPayload(incoming))).toEqual(matrix)
    return matrix
  }
  expect(validate([line('1', id, '1', '9')])).toEqual([])
  expect(validate([line('1', id, 'BAD', '9')])).toContainEqual(
    expect.stringContaining('invalid_C829_indicator_or_index'),
  )
  expect(validate([line('1', id, '1', '9'), line('2', id, '2', '9')])).toContainEqual(
    expect.stringContaining('per_object_register_sequence_invalid'),
  )
})

it('Z14N ignores an isolated extra C829 only with its own reason and omitted identity', () => {
  const validate = (identity: string | string[], register: string, ...reasons: string[]) => {
    const parts: Parts[] = [
      ...head(),
      ['LIN', '1', '', identity, ['1', register]],
      ...reasons.flatMap((reason) => characteristic('Z13', reason)),
    ]
    const wire = input(raw(parts, 'Z14').replace('23-DDQ-PRODAT', '23-DGI-PRODAT'), 'Z14')
    return validateFieldMatrixPayload({ ...wire, direction: 'inbound' }, canonicalProdat26AFieldRules('Z14')).filter(
      (issue) => issue.blocking && issue.code === 'PRODAT_REGISTER_STRUCTURE_INVALID',
    )
  }
  expect(validate('', '1', 'Z96')).toEqual([])
  expect(validate('', '1', ' Z96')).not.toEqual([])
  expect(validate('', '1')).not.toEqual([])
  expect(validate('', '1', 'S17')).not.toEqual([])
  expect(validate('', '1', 'Z96', 'Z96')).not.toEqual([])
  expect(validate('BAD', '1', 'Z96')).not.toEqual([])
  expect(validate(['', '', ''], '1', 'Z96')).not.toEqual([])
  expect(validate('', 'BAD', 'Z96')).not.toEqual([])
})

it('Z14N retains its canonical decision without requiring an identity for ignored 258', () => {
  const decide = (extra: boolean) => {
    const parts: Parts[] = [
      extra ? ['LIN', '1', '', '', ['1', '1']] : ['LIN', '1'],
      ...characteristic('Z13', 'Z96'),
      ...characteristic('Z23', 'A76'),
      ['RFF', ['LI', 'CASE-A']],
    ]
    return resolveCanonicalRuntimeDecision(permissionAckMessage('Z14', 'Z96', 'A76', null, undefined, parts))
  }
  const withExtra = decide(true)
  expect(withExtra.prodatIgnoredFields).toContainEqual(
    expect.objectContaining({
      fieldNumber: '258',
      occurrence: expect.objectContaining({ lineIndex: 0, lineItemReference: 'CASE-A' }),
    }),
  )
  for (const result of [decide(false), withExtra]) {
    expect(result.syntaxDecision).toBe('accepted')
    expect(result.issues.map((i) => i.code)).toEqual([])
    expect(result.applicationDecision).toBe('accepted')
    expect(result.responsePlan.some((i) => i.family === 'APERAK' && i.outcome === 'negative')).toBe(false)
  }
})

it.each(['Z14', 'Z15'])('%s S19 remains held with and without extra C829', (code) => {
  for (const add of [false, true]) {
    const parts: Parts[] = permissionAckObject(
      code,
      'S19',
      code === 'Z14' ? 'A74' : 'A75',
      code === 'Z14' ? null : 'B77',
    ).map((part) => (add && part[0] === 'LIN' ? [...part, ['1', '1']] : part))
    const message = permissionAckMessage(code, 'S19', null, null, undefined, parts)
    const at = '2027-04-15T12:00:00Z'
    const raw_payload = String(message.raw_payload)
      .replace('E2SE6A', 'E2SE7A')
      .replaceAll('20260917', '20270415')
      .replaceAll('20261001', '20270501')
      .replace('260917:', '270415:')
    const result = resolveCanonicalRuntimeDecision({ ...message, raw_payload, message_received_at: at, created_at: at })
    expect(result.syntaxDecision).toBe('accepted')
    expect(result.applicationDecision, JSON.stringify(result.decisionTrace)).toBe('manual_review')
    expect(result.decisionTrace.join(' ')).toContain('ediel_energy_sharing_activation_held')
    expect(result.responsePlan.filter((item) => item.family === 'APERAK')).toEqual([])
  }
})

// P26.A r4 and P27.A r1 pp.17,121. A C829 on a single Z05 object
// neither declares a register chain nor grants authority to end supply.
const z05Acks = ['Z22', 'Z23', 'Z24', 'Z25'].flatMap((tx) => ['P26', 'P27'].map((edition) => ({ tx, edition })))
it.each(z05Acks)('Z05 $tx $edition keeps its own ACK decision with extra 258', ({ tx, edition }) => {
  const newer = edition === 'P27'
  const { baseline, extra, scope } = z05Fixture(tx, newer)
  const at = newer ? '2027-04-15T12:00:00Z' : '2026-09-17T12:00:00Z'
  const decide = (payload: string) => resolveCanonicalRuntimeDecision({
    ...source(payload, 'Z05'), message_received_at: at, created_at: at,
  })
  for (const result of [decide(baseline), decide(extra)]) {
    expect(result.syntaxDecision).toBe('accepted')
    expect(result.applicationDecision, JSON.stringify(result.issues)).toBe(tx === 'Z25' ? 'manual_review' : 'accepted')
    expect(result.responsePlan.filter((item) => item.family === 'APERAK' && item.outcome === 'negative')).toEqual([])
    if (tx === 'Z25') {
      expect(result.decisionTrace.join(' ')).toContain('prodat_bilateral_capability_required')
      expect(result.responsePlan.filter((item) => item.family === 'APERAK')).toEqual([])
    }
  }
  if (tx === 'Z25') return
  const ack = renderAperakEdiel({
    source: { id: 'source', messageFamily: 'PRODAT', messageCode: 'Z05', rawPayload: extra },
    refs: {}, externalReference: 'ACK-D', transactionReference: 'ACK-T', outcome: 'positive',
    prodatAcknowledgementLineIndices: [scope.registers[0].segmentIndex],
  })
  expect(ack.segments).toContain('BGM+++34')
  expect(ack.segments.filter((segment) => segment.startsWith('RFF+LI:'))).toEqual(['RFF+LI:CLOSE-CASE'])
  expect(ack.segments).toContain('RFF+Z07:' + CLOSURE_OBJECT)
  if (tx === 'Z22' || tx === 'Z23') {
    expect(readClosureSourceWire(baseline, scope)?.reason).toBe(tx)
    expect(readClosureSourceWire(extra, scope)).toBeNull()
  }
})

it('Z05 keeps real invoicee, line number and identity failures alongside extra 258', () => {
  const validate = (first: Parts, parties: Parts[] = []) => {
    const wire = input(raw([...head(), first, ...characteristic('Z13', 'Z22'), ...parties], 'Z05'), 'Z05')
    const inbound = { ...wire, direction: 'inbound' as const }
    return {
      invoicee: validateProdatInvoicee(inbound).filter((i) => i.blocking).map((i) => i.code),
      structure: validateProdatRegisterPayload(inbound).filter((i) => i.blocking).map((i) => i.description),
    }
  }
  const object = line('1', CLOSURE_OBJECT, '1', '9')
  const party = ['NAD', 'IV', ['BILL', '', '89'], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE']
  expect(validate(object, [party]).invoicee).toEqual([])
  expect(validate(object, [party, party]).invoicee).toEqual(['PRODAT_INVOICEE_CARDINALITY_INVALID'])
  expect(validate(line('2', CLOSURE_OBJECT, '1', '9')).structure).toContainEqual(
    expect.stringContaining('global_sequence_must_increment_from_one'),
  )
  expect(validate(['LIN', '1', '', '', ['1', '1']]).structure).toContainEqual(
    expect.stringContaining('register_requires_explicit_object_identity'),
  )
})

it.each([
  ['Town++12345', 'accepted', true],
  ['++', 'accepted', true],
  ['Town++12 345', 'accepted', true],
  ['Town++1234567890', 'rejected', false],
  ['A'.repeat(36) + '++12345', 'rejected', false],
] as const)('P27 Z05 NAD+IT applies D02/D03 to %s', (address, syntax, accepted) => {
  const { baseline } = z05Fixture('Z22', true)
  expect(baseline).toContain('Town++12345')
  const at = '2027-04-15T12:00:00Z'
  const result = resolveCanonicalRuntimeDecision({
    ...source(baseline.replace('Town++12345', address), 'Z05'), message_received_at: at, created_at: at,
  })
  expect(result.syntaxDecision).toBe(syntax)
  expect(result.issues.map(issue => issue.code)).not.toContain('PRODAT_DEPENDENT_CONDITION_MISSING')
  expect(result.applicationDecision === 'accepted').toBe(accepted)
})

// P27 p120 governs writing. The inbound F235 row does not mandate a rejection.
it.each([['12345', false], ['12 345', true]] as const)('outbound D02 postcode %s', (postcode, blocked) => {
  const wire = raw([...head(), ['LIN', '1', '', [CLOSURE_OBJECT, '', '', '9']],
    ['NAD', 'IT', [CLOSURE_OBJECT, '', '', '9'], '', '', 'Street', 'Town', '', postcode, 'SE']], 'Z01')
  const rules = canonicalProdat26AFieldRules('Z01', { at: '2027-04-15', variant: 'Z01L' })
    .filter(rule => rule.fieldNumber === '235')
  expect(rules).toHaveLength(1)
  const issues = validateFieldMatrixPayload({ ...input(wire, 'Z01'), direction: 'outbound' }, rules)
  expect(issues.filter(issue => issue.blocking).map(issue => issue.code))
    .toEqual(blocked ? ['FIELD_MATRIX_FIELD_FORMAT_INVALID'] : [])
})
