from pathlib import Path
import subprocess as sp,difflib,sys
def edit(path,*changes):
    old=sp.check_output(['git','-C','../claim888','show','75b659c47d3d8d66a7e65bc20f0a041cb54a0c98:'+path]).decode()
    new=old
    for a,b in changes:
        assert new.count(a)==1
        new=new.replace(a,b)
    sys.stdout.writelines(difflib.unified_diff(old.splitlines(1),new.splitlines(1),'a/'+path,'b/'+path))
edit('lib/customer-contracts/agreementPdf.ts',('''export function buildAgreementPdfAttachment(input: AgreementPdfInput): EmailAttachment {
  const safeContractNumber = input.contractNumber.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'avtal'
  return {
    filename: `avtalsbekraftelse-${safeContractNumber}.pdf`,''','''export function confirmationFilename(contractNumber: string): string {
  const safeContractNumber = contractNumber.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'avtal'
  return `avtalsbekraftelse-${safeContractNumber}.pdf`
}

export function buildAgreementPdfAttachment(input: AgreementPdfInput): EmailAttachment {
  return {
    filename: confirmationFilename(input.contractNumber),'''))
edit('lib/customer-contracts/onlineSigning.ts', ('import { buildAgreementPdfAttachment }', 'import { buildAgreementPdfAttachment, confirmationFilename }'),('filename: `avtalsbekraftelse-${contractNumber}.pdf`,','filename: confirmationFilename(contractNumber),'))
edit('lib/customers/poaDocuments.ts', ('// A lost pointer is not a first capture.','''/** Read only the original. Never regenerate, reserve or accept a customer-level fallback. */
export async function readConfirmationPoaPdf(scope: PoaDocumentScope, path: string, hash: string): Promise<Buffer> {
  const expected = `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/fullmakt-${hash}.pdf`
  if (path !== expected || !/^[a-f0-9]{64}$/.test(hash) || !Object.values(scope).every(x => /^[A-Za-z0-9_-]+$/.test(x))) {
    throw new Error('confirmation_poa_archive_invalid')
  }
  return downloadVerifiedArchive(path, scope, hash)
}

// A lost pointer is not a first capture.'''))
