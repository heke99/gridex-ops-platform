// For tests about something else than the terms: villkor.pdf is made, with the real note and errors.
// The real file is tested in signed-contract-terms.test.ts and the delivery tests.
export const contractTermsMock = async (original: () => Promise<unknown>) => ({
  ...(await original() as Record<string, unknown>),
  signedContractTermsAttachment: async () => ({ filename: 'villkor.pdf', content: 'JVBERg==', contentType: 'application/pdf' }),
})
