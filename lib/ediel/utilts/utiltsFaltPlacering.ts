import { faltkrav } from '@/lib/ediel/rulebook/faltkrav'

// Var UTILTS-fälten ligger (segment, omfång och semantisk nyckel) och i vilka
// meddelanden de förekommer. Fältkraven (R/D/O/X) står inte här: de läses ur
// regelregistret (lib/ediel/rulebook/faltkrav.ts). Den gamla fältkatalogen
// utiltsFieldMatrix.ts är borttagen (rättningsplanen steg 6); dess luckor i matrisen
// är registerregler (quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json).
//
// Fält 520 förekommer i flera värdegrenar. Varje gren har en egen semanticKey så att
// mätarställningens, kvantitetens och maxeffektens kvalitet aldrig skriver över varandra.

export type UtiltsFieldRequirement = 'R' | 'D' | 'O' | 'X'

export type UtiltsCurrentMessageCode =
  | 'E30' | 'E31' | 'E66' | 'E72' | 'E73' | 'E74'
  | 'S01' | 'S02' | 'S03' | 'S04' | 'S05' | 'S06' | 'S07'

export type UtiltsFieldScope = 'header' | 'transaction' | 'observation'

export type UtiltsFieldRule = {
  ruleKey: string
  fieldNo: string
  semanticKey: string
  fieldLabel: string
  segmentPath: string
  scope: UtiltsFieldScope
  /** Fältkravet per meddelande där fältet förekommer, läst ur regelregistret. */
  requirements: Readonly<Partial<Record<UtiltsCurrentMessageCode, UtiltsFieldRequirement>>>
  condition?: string
  sourceGuide: '25-A-3'
}

type Placering = Omit<UtiltsFieldRule, 'requirements' | 'sourceGuide'> & { codes: readonly UtiltsCurrentMessageCode[] }

const normalCodes: readonly UtiltsCurrentMessageCode[] = [
  'E30', 'E31', 'E66', 'E72', 'E73', 'E74',
  'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07',
] as const

const PLACERINGAR: readonly Placering[] = [
  { ruleKey: '311_application_reference', fieldNo: '311', semanticKey: 'application_reference', fieldLabel: 'Application Reference', segmentPath: 'UNB/0026', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '312_association_assigned_code', fieldNo: '312', semanticKey: 'association_assigned_code', fieldLabel: 'Association assigned code', segmentPath: 'UNH/S009/0057', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '202_document_name_code', fieldNo: '202', semanticKey: 'document_name_code', fieldLabel: 'Document name code', segmentPath: 'BGM/C002/1001', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '203_document_identifier', fieldNo: '203', semanticKey: 'document_identifier', fieldLabel: 'Document identifier', segmentPath: 'BGM/C106/1004', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '204_message_function', fieldNo: '204', semanticKey: 'message_function', fieldLabel: 'Message function', segmentPath: 'BGM/1225', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '313_request_acknowledgement', fieldNo: '313', semanticKey: 'request_acknowledgement', fieldLabel: 'Request for acknowledgement', segmentPath: 'BGM/4343', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '205_message_date', fieldNo: '205', semanticKey: 'message_date', fieldLabel: 'Message date', segmentPath: 'DTM+137/C507/2380', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '206_timezone', fieldNo: '206', semanticKey: 'timezone_offset', fieldLabel: 'Time zone', segmentPath: 'DTM+735/C507/2380', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '501_sector_area', fieldNo: '501', semanticKey: 'sector_area', fieldLabel: 'Sector area', segmentPath: 'MKS/7293', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '502_phase_domain', fieldNo: '502', semanticKey: 'phase_domain', fieldLabel: 'Phase / Domain', segmentPath: 'MKS/C332/3496', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '207_sender', fieldNo: '207', semanticKey: 'sender_ediel_id', fieldLabel: 'Sender', segmentPath: 'SG2/NAD+MS/C082/3039', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '208_receiver', fieldNo: '208', semanticKey: 'receiver_ediel_id', fieldLabel: 'Recipient', segmentPath: 'SG2/NAD+MR/C082/3039', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'] },
  { ruleKey: '509_ancillary_role', fieldNo: '509', semanticKey: 'ancillary_role', fieldLabel: 'Ancillary role', segmentPath: 'SG2/NAD/<role>/3035', scope: 'header', codes: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'], condition: 'Role qualifier is resolved from the message-specific actor rule.' },
  { ruleKey: 'planning_505_transaction_id', fieldNo: '505', semanticKey: 'transaction_id', fieldLabel: 'Transaction id', segmentPath: 'SG5/IDE+24/C206/7402', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_209_metering_point', fieldNo: '209', semanticKey: 'metering_point_id', fieldLabel: 'Metering point id', segmentPath: 'SG5/LOC+172/C517/3225', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_260a_grid_area', fieldNo: '260a', semanticKey: 'grid_area_id', fieldLabel: 'Metering grid area', segmentPath: 'SG5/LOC+239/C517/3225', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_262_balance_responsible', fieldNo: '262', semanticKey: 'balance_responsible_id', fieldLabel: 'Balance responsible', segmentPath: 'SG5/NAD+DDK/C082/3039', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_510_balance_supplier', fieldNo: '510', semanticKey: 'balance_supplier_id', fieldLabel: 'Balance supplier', segmentPath: 'SG5/NAD+DDQ/C082/3039', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_506_product', fieldNo: '506', semanticKey: 'product_id', fieldLabel: 'Product identification', segmentPath: 'SG5/LIN/C212/7140', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_511_time_series_product', fieldNo: '511', semanticKey: 'time_series_product', fieldLabel: 'Time series product', segmentPath: 'SG5/PIA+1/C212/7140', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_245_delivery_period', fieldNo: '245', semanticKey: 'delivery_period', fieldLabel: 'Delivery period', segmentPath: 'SG5/DTM+324/C507/2380', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_532_latest_update', fieldNo: '532', semanticKey: 'latest_update_date', fieldLabel: 'Latest update date', segmentPath: 'SG5/DTM+368/C507/2380', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_508_resolution', fieldNo: '508', semanticKey: 'resolution', fieldLabel: 'Resolution', segmentPath: 'SG5/DTM+354/C507/2380', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_223_reason', fieldNo: '223', semanticKey: 'reason_for_transaction', fieldLabel: 'Reason for transaction', segmentPath: 'SG5/STS+7/C556/9013', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_264_unit', fieldNo: '264', semanticKey: 'unit', fieldLabel: 'Unit', segmentPath: 'SG5/MEA+AAZ/C174/6411', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_226_prodat_reference', fieldNo: '226', semanticKey: 'prodat_transaction_reference', fieldLabel: 'PRODAT transaction reference', segmentPath: 'SG6/RFF+TN/C506/1154', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_254_settlement_method', fieldNo: '254', semanticKey: 'settlement_method', fieldLabel: 'Settlement method', segmentPath: 'SG7/CCI+++E02/CAV/C889/7111', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_513_metering_point_type', fieldNo: '513', semanticKey: 'metering_point_type', fieldLabel: 'Metering point type', segmentPath: 'SG7/CCI+++E12/CAV/C889/7111', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_507a_default_metering_points', fieldNo: '507a', semanticKey: 'default_metering_point_count', fieldLabel: 'Default number of metering points', segmentPath: 'SG7/CCI+++Z01/CAV/C889/7110', scope: 'transaction', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_514_observation_id', fieldNo: '514', semanticKey: 'observation_id', fieldLabel: 'Observation id', segmentPath: 'SG8/SEQ/C286/1050', scope: 'observation', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_515_planned_quantity', fieldNo: '515', semanticKey: 'planned_periodic_quantity', fieldLabel: 'Period quantity planned', segmentPath: 'SG11/QTY+135/C186/6060', scope: 'observation', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'planning_520_quantity_quality', fieldNo: '520', semanticKey: 'planned_quantity_quality', fieldLabel: 'Quantity quality', segmentPath: 'SG11/STS+8/C555/4405', scope: 'observation', codes: ['S02', 'S03', 'S04'], condition: 'Required in S02 when field 515 has lower quality than approved.' },
  { ruleKey: 'planning_507b_diverging_metering_points', fieldNo: '507b', semanticKey: 'diverging_metering_point_count', fieldLabel: 'Diverging number of metering points', segmentPath: 'SG12/CCI+++Z01/CAV/C889/7110', scope: 'observation', codes: ['S02', 'S03', 'S04'] },
  { ruleKey: 'ops_505_transaction_id', fieldNo: '505', semanticKey: 'transaction_id', fieldLabel: 'Transaction id', segmentPath: 'SG5/IDE+24/C206/7402', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_209_metering_point', fieldNo: '209', semanticKey: 'metering_point_id', fieldLabel: 'Metering point id', segmentPath: 'SG5/LOC+172/C517/3225', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'E66 uses 209 for normal accounting-point data; regulating-object data uses field 533.' },
  { ruleKey: 'ops_533_station_group', fieldNo: '533', semanticKey: 'station_group_id', fieldLabel: 'Station group id', segmentPath: 'SG5/LOC+175/C517/3225', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_260a_grid_area', fieldNo: '260a', semanticKey: 'grid_area_id', fieldLabel: 'Metering grid area', segmentPath: 'SG5/LOC+239/C517/3225', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_260b_grid_area_source', fieldNo: '260b', semanticKey: 'grid_area_source_id', fieldLabel: 'Metering grid area source', segmentPath: 'SG5/LOC+232/C517/3225', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: '260b and 260c are a pair.' },
  { ruleKey: 'ops_260c_grid_area_sink', fieldNo: '260c', semanticKey: 'grid_area_sink_id', fieldLabel: 'Metering grid area sink', segmentPath: 'SG5/LOC+233/C517/3225', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: '260b and 260c are a pair.' },
  { ruleKey: 'ops_262_balance_responsible', fieldNo: '262', semanticKey: 'balance_responsible_id', fieldLabel: 'Balance responsible', segmentPath: 'SG5/NAD+DDK/C082/3039', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_510_balance_supplier', fieldNo: '510', semanticKey: 'balance_supplier_id', fieldLabel: 'Balance supplier', segmentPath: 'SG5/NAD+DDQ/C082/3039', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_524_buyer', fieldNo: '524', semanticKey: 'buyer_id', fieldLabel: 'Buyer', segmentPath: 'SG5/NAD+BY/C082/3039', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_525_seller', fieldNo: '525', semanticKey: 'seller_id', fieldLabel: 'Seller', segmentPath: 'SG5/NAD+SE/C082/3039', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_526_system_operator', fieldNo: '526', semanticKey: 'system_operator_id', fieldLabel: 'System operator', segmentPath: 'SG5/NAD+EZ/C082/3039', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_506_product', fieldNo: '506', semanticKey: 'product_id', fieldLabel: 'Product identification', segmentPath: 'SG5/LIN/C212/7140', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_511_time_series_product', fieldNo: '511', semanticKey: 'time_series_product', fieldLabel: 'Time series product', segmentPath: 'SG5/PIA+1/C212/7140', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_245_delivery_period', fieldNo: '245', semanticKey: 'delivery_period', fieldLabel: 'Delivery period', segmentPath: 'SG5/DTM+324/C507/2380', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_512_registration_date', fieldNo: '512', semanticKey: 'registration_date', fieldLabel: 'Registration date', segmentPath: 'SG5/DTM+597/C507/2380', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_532_latest_update', fieldNo: '532', semanticKey: 'latest_update_date', fieldLabel: 'Latest update date', segmentPath: 'SG5/DTM+368/C507/2380', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_508_resolution', fieldNo: '508', semanticKey: 'resolution', fieldLabel: 'Resolution', segmentPath: 'SG5/DTM+354/C507/2380', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_223_reason', fieldNo: '223', semanticKey: 'reason_for_transaction', fieldLabel: 'Reason for transaction', segmentPath: 'SG5/STS+7/C556/9013', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_264_unit', fieldNo: '264', semanticKey: 'unit', fieldLabel: 'Unit', segmentPath: 'SG5/MEA+AAZ/C174/6411', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_226_prodat_reference', fieldNo: '226', semanticKey: 'prodat_transaction_reference', fieldLabel: 'PRODAT transaction reference', segmentPath: 'SG6/RFF+TN/C506/1154', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_254_settlement_method', fieldNo: '254', semanticKey: 'settlement_method', fieldLabel: 'Settlement method', segmentPath: 'SG7/CCI+++E02/CAV/C889/7111', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_507a_default_metering_points', fieldNo: '507a', semanticKey: 'default_metering_point_count', fieldLabel: 'Default number of metering points', segmentPath: 'SG7/CCI+++Z01/CAV/C889/7110', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_513_metering_point_type', fieldNo: '513', semanticKey: 'metering_point_type', fieldLabel: 'Metering point type', segmentPath: 'SG7/CCI+++E12/CAV/C889/7111', scope: 'transaction', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_514_observation_id', fieldNo: '514', semanticKey: 'observation_id', fieldLabel: 'Observation id', segmentPath: 'SG8/SEQ/C286/1050', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_527_register_id', fieldNo: '527', semanticKey: 'register_id', fieldLabel: 'Register id', segmentPath: 'SG8/RFF+AES/C506/1154', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_224_meter_number', fieldNo: '224', semanticKey: 'meter_number', fieldLabel: 'Meter number', segmentPath: 'SG8/RFF+MG|SE/C506/1154', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_522_monetary_amount', fieldNo: '522', semanticKey: 'monetary_amount', fieldLabel: 'Monetary amount', segmentPath: 'SG8/MOA+9/C516/5004', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_269a_amount_currency', fieldNo: '269a', semanticKey: 'monetary_currency', fieldLabel: 'Currency for monetary amount', segmentPath: 'SG8/MOA+9/C516/6345', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_523_price', fieldNo: '523', semanticKey: 'price_amount', fieldLabel: 'Price amount', segmentPath: 'SG10/PRI/C509/5118', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_269b_price_currency', fieldNo: '269b', semanticKey: 'price_currency', fieldLabel: 'Currency for price', segmentPath: 'SG10/CUX+2/6345', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_517_meter_reading', fieldNo: '517', semanticKey: 'meter_reading', fieldLabel: 'Meter reading', segmentPath: 'SG11/QTY+220/C186/6060', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'Presence must be distinguished from the literal NULL measurement value.' },
  { ruleKey: 'ops_530a_meter_reading_date', fieldNo: '530a', semanticKey: 'meter_reading_date', fieldLabel: 'Meter reading date', segmentPath: 'SG11/DTM+597/C507/2380', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'Required when meter-reading field 517 is sent.' },
  { ruleKey: 'ops_520_meter_reading_quality', fieldNo: '520', semanticKey: 'meter_reading_quality', fieldLabel: 'Meter reading quality', segmentPath: 'SG11/STS+8/C555/4405', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'E30 meter-stand branch: required when the meter reading has lower quality than approved.' },
  { ruleKey: 'ops_309_meter_reading_origin', fieldNo: '309', semanticKey: 'meter_reading_origin', fieldLabel: 'Origin of meter stand', segmentPath: 'SG12/CCI+++E22/CAV/C889/7111', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_516_period_quantity', fieldNo: '516', semanticKey: 'periodic_quantity', fieldLabel: 'Periodic quantity reached', segmentPath: 'SG11/QTY+136/C186/6060', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'E31/S01/S05 R applies to the energy-volume branch; the group is not used for price/amount-only branches.' },
  { ruleKey: 'ops_520_quantity_quality', fieldNo: '520', semanticKey: 'quantity_quality', fieldLabel: 'Quantity quality', segmentPath: 'SG11/STS+8/C555/4405', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'Required when field 516 has lower quality than approved; excluded where product-specific rules say so.' },
  { ruleKey: 'ops_521_maximum_power', fieldNo: '521', semanticKey: 'maximum_power', fieldLabel: 'Maximum supplied quantity', segmentPath: 'SG11/QTY+42/C186/6060', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'ops_530b_maximum_power_timestamp', fieldNo: '530b', semanticKey: 'maximum_power_timestamp', fieldLabel: 'Processing date for maximum power', segmentPath: 'SG11/DTM+597/C507/2380', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'Used when maximum power refers to a specific point in time, not when it covers the whole delivery period.' },
  { ruleKey: 'ops_520_maximum_power_quality', fieldNo: '520', semanticKey: 'maximum_power_quality', fieldLabel: 'Maximum power quality', segmentPath: 'SG11/STS+8/C555/4405', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'Required when maximum-power value has lower quality than approved.' },
  { ruleKey: 'ops_259_meter_time_frame', fieldNo: '259', semanticKey: 'meter_time_frame', fieldLabel: 'Meter time frame', segmentPath: 'SG12/CCI+++E07/CAV/C889/7111', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'], condition: 'Maximum-power branch uses E12 (Peak).' },
  { ruleKey: 'ops_507b_diverging_metering_points', fieldNo: '507b', semanticKey: 'diverging_metering_point_count', fieldLabel: 'Diverging number of metering points', segmentPath: 'SG12/CCI+++Z01/CAV/C889/7110', scope: 'observation', codes: ['E30', 'E31', 'E66', 'S01', 'S05', 'S07'] },
  { ruleKey: 'request_505_transaction_id', fieldNo: '505', semanticKey: 'transaction_id', fieldLabel: 'Transaction id', segmentPath: 'SG5/IDE+24/C206/7402', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_209_metering_point', fieldNo: '209', semanticKey: 'metering_point_id', fieldLabel: 'Metering point id', segmentPath: 'SG5/LOC+172/C517/3225', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_533_station_group', fieldNo: '533', semanticKey: 'station_group_id', fieldLabel: 'Station group id', segmentPath: 'SG5/LOC+175/C517/3225', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_260a_grid_area', fieldNo: '260a', semanticKey: 'grid_area_id', fieldLabel: 'Metering grid area', segmentPath: 'SG5/LOC+239/C517/3225', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_260b_grid_area_source', fieldNo: '260b', semanticKey: 'grid_area_source_id', fieldLabel: 'Metering grid area source', segmentPath: 'SG5/LOC+232/C517/3225', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'], condition: 'Always paired with 260c; requested-message subtype may forbid the source/sink representation.' },
  { ruleKey: 'request_260c_grid_area_sink', fieldNo: '260c', semanticKey: 'grid_area_sink_id', fieldLabel: 'Metering grid area sink', segmentPath: 'SG5/LOC+233/C517/3225', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'], condition: 'Always paired with 260b; requested-message subtype may forbid the source/sink representation.' },
  { ruleKey: 'request_262_balance_responsible', fieldNo: '262', semanticKey: 'balance_responsible_id', fieldLabel: 'Balance responsible', segmentPath: 'SG5/NAD+DDK/C082/3039', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_510_balance_supplier', fieldNo: '510', semanticKey: 'balance_supplier_id', fieldLabel: 'Balance supplier', segmentPath: 'SG5/NAD+DDQ/C082/3039', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_524_buyer', fieldNo: '524', semanticKey: 'buyer_id', fieldLabel: 'Buyer', segmentPath: 'SG5/NAD+BY/C082/3039', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_525_seller', fieldNo: '525', semanticKey: 'seller_id', fieldLabel: 'Seller', segmentPath: 'SG5/NAD+SE/C082/3039', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_526_system_operator', fieldNo: '526', semanticKey: 'system_operator_id', fieldLabel: 'System operator', segmentPath: 'SG5/NAD+EZ/C082/3039', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_506_product', fieldNo: '506', semanticKey: 'product_id', fieldLabel: 'Product identification', segmentPath: 'SG5/LIN/C212/7140', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_511_time_series_product', fieldNo: '511', semanticKey: 'time_series_product', fieldLabel: 'Time series product', segmentPath: 'SG5/PIA+1/C212/7140', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_245_delivery_period', fieldNo: '245', semanticKey: 'delivery_period', fieldLabel: 'Requested delivery period', segmentPath: 'SG5/DTM+324/C507/2380', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_223_reason', fieldNo: '223', semanticKey: 'reason_for_transaction', fieldLabel: 'Reason for transaction', segmentPath: 'SG5/STS+7/C556/9013', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_503_requested_message_type', fieldNo: '503', semanticKey: 'requested_message_type', fieldLabel: 'Reference to requested UTILTS message type', segmentPath: 'SG6/RFF/C506/1153', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_254_settlement_method', fieldNo: '254', semanticKey: 'settlement_method', fieldLabel: 'Settlement method', segmentPath: 'SG7/CCI+++E02/CAV/C889/7111', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
  { ruleKey: 'request_513_metering_point_type', fieldNo: '513', semanticKey: 'metering_point_type', fieldLabel: 'Metering point type', segmentPath: 'SG7/CCI+++E12/CAV/C889/7111', scope: 'transaction', codes: ['E72', 'E73', 'E74', 'S06'] },
]

function kravUrRegistret(placering: Placering): UtiltsFieldRule['requirements'] {
  const krav: Partial<Record<UtiltsCurrentMessageCode, UtiltsFieldRequirement>> = {}
  for (const code of placering.codes) {
    const varde = faltkrav('UTILTS', code, placering.fieldNo, { semantik: placering.semanticKey })
    if (varde !== '-') krav[code] = varde
  }
  return Object.freeze(krav)
}

/** UTILTS-fälten med fältkrav ur regelregistret. Kraven läses lat första gången en rad behöver dem. */
export const UTILTS_25_A_3_FIELD_RULES: readonly UtiltsFieldRule[] = Object.freeze(PLACERINGAR.map(({ codes, ...placering }) => {
  let krav: UtiltsFieldRule['requirements'] | null = null
  const row = { ...placering, sourceGuide: '25-A-3' } as UtiltsFieldRule
  Object.defineProperty(row, 'requirements', { enumerable: true, get: () => (krav ??= kravUrRegistret({ ...placering, codes })) })
  return Object.freeze(row)
}))

export function getUtiltsFieldRules(messageCode: string | null | undefined): readonly UtiltsFieldRule[] {
  const code = String(messageCode ?? '').trim().toUpperCase() as UtiltsCurrentMessageCode
  if (!normalCodes.includes(code)) return []
  return UTILTS_25_A_3_FIELD_RULES.filter((entry) => entry.requirements[code] != null)
}

export function getUtiltsFieldRequirement(
  messageCode: string | null | undefined,
  fieldNo: string,
  semanticKey?: string,
): UtiltsFieldRequirement | null {
  const code = String(messageCode ?? '').trim().toUpperCase() as UtiltsCurrentMessageCode
  if (!normalCodes.includes(code)) return null

  const matches = UTILTS_25_A_3_FIELD_RULES.filter((entry) =>
    entry.fieldNo === fieldNo &&
    entry.requirements[code] != null &&
    (!semanticKey || entry.semanticKey === semanticKey),
  )

  if (matches.length === 0) return null
  if (matches.length > 1 && !semanticKey) {
    throw new Error(`utilts_field_semantic_key_required:${code}:${fieldNo}`)
  }
  return matches[0].requirements[code] ?? null
}

export function assertUtiltsFieldMatrixConsistency(): void {
  const keys = new Set<string>()
  for (const entry of UTILTS_25_A_3_FIELD_RULES) {
    if (keys.has(entry.ruleKey)) throw new Error(`utilts_field_rule_duplicate:${entry.ruleKey}`)
    keys.add(entry.ruleKey)

    for (const [code, requirement] of Object.entries(entry.requirements)) {
      if (!normalCodes.includes(code as UtiltsCurrentMessageCode)) {
        throw new Error(`utilts_field_rule_unknown_message:${entry.ruleKey}:${code}`)
      }
      if (!['R', 'D', 'O', 'X'].includes(String(requirement))) {
        throw new Error(`utilts_field_rule_invalid_requirement:${entry.ruleKey}:${String(requirement)}`)
      }
    }
  }
}
