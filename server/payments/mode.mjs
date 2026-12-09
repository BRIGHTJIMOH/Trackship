// Keys select the provider environment; a second explicit gate controls live rollout.
// This flag does not assert merchant approval, settlement readiness or deployment verification.
export function paymentModeAllowed(providers,env){
 return Boolean(providers.paymentReady&&(providers.mode==='test'||providers.mode==='live'&&env.SENDRACK_PAYMENTS_LIVE_ENABLED==='true'));
}
