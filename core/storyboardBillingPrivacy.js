const billingFields = [
  'libtvAccount', 'libtvScope', 'libtvSlotId', 'libtvIdentity',
  'libtvOwnerKey', 'libtvAccountId', 'libtvProjectId', 'libtvSpaceName',
];

export function withoutStoryboardBilling(value) {
  if (!value || !billingFields.some(key => Object.hasOwn(value, key))) return value;
  const shareable = { ...value };
  for (const key of billingFields) delete shareable[key];
  return shareable;
}

function shareableShot(shot) {
  const shareable = withoutStoryboardBilling(shot);
  const config = withoutStoryboardBilling(shareable?.generationConfig);
  return config === shareable?.generationConfig ? shareable : { ...shareable, generationConfig: config };
}

export function shareableStoryboardPatch(payload) {
  const shared = withoutStoryboardBilling(payload);
  return {
    ...shared,
    ...(shared.settings ? { settings: withoutStoryboardBilling(shared.settings) } : {}),
    ...(shared.updates ? { updates: shareableShot(shared.updates) } : {}),
    ...(shared.base ? { base: shareableShot(shared.base) } : {}),
    ...(Array.isArray(shared.prompts) ? { prompts: shared.prompts.map(shareableShot) } : {}),
  };
}
