// A-KVITTENSKLOCKOR (steg 8): the technical CONTRL clocks. All are completed by
// the first sent CONTRL; each keeps its own due time and late-CONTRL measurement.
// contrl_due: ACK-FRIST-30MIN from local ingress (EIFS 2025:1).
// contrl_normal_due: CONTRL-FRIST-3MIN from arrival at the EDI converter (T 24.A r7 s. 12).
// contrl_sender_due: ACK-FRIST-30MIN from the sender's UNB time (T 24.A r7 s. 12).
export const TECHNICAL_CONTRL_TIMER_TYPES: ReadonlySet<string> = new Set(['contrl_due', 'contrl_normal_due', 'contrl_sender_due'])
