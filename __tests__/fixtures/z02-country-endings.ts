// r4456: GR.08, GR.20
// Endings of NAD+UD (316), NAD+IT (237) and NAD+IV (318) after the postcode, up to the segment terminator. None of
// them may stop a received Z02. The decision and the database are proven with this same list.
export const Z02_COUNTRY_ENDINGS=[['missing',''],['missing after a postcode with a trailing blank',' '],['missing after a postcode with a released blank','? '],
 ['empty','+'],['blank','+ '],['blank with a tab','+ \t'],['released blank','+? '],['a carriage return','+\r'],
 ['right','+SE'],['right with a trailing blank','+SE '],['right with a trailing tab','+SE\t'],['right with a released blank','+SE? '],
 ['right with a trailing carriage return','+SE\r'],['right with a blank before a line break','+SE \r\n'],['right with a blank after a line break','+SE\n '],
 ['right between blanks','+ SE '],['right with a released letter and a blank','+S?E '],['in small letters with a blank','+se '],
 ['another','+NO'],['another with a trailing blank','+NO '],['another with a released blank','+NO? '],['digits with a blank','+12 '],
 ['a released release character','+??'],['a released release character and a blank','+?? '],['a released release character and a released blank','+??? '],
 ['a released separator and a blank','+?+ '],['a released terminator and a blank',"+?' "],['a full stop and a blank','+. '],['too long with a blank','+SES ']] as const
