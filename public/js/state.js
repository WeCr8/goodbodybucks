/**
 * state.js — Shared mutable application state.
 * Import and mutate `state` to share values across modules.
 */

export const state = {
  familyId:    "",
  currentUser: null,  // { uid, email, role: 'admin' | 'kid', name? }
  catalogData: null,  // catalog in UI list shape (cost_gb for display)
  catalogMap:  null,  // catalog as stored in Firestore (integer cents)
  family:      null,  // { name, ownerUid }
  kidsCache:   null,  // last loadState() kids (parents)
  pendingPurchase: null, // active purchase modal context
};
