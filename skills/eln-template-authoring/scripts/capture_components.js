() => {
  // GodAxe 3.10.1 diagnostic adapter. Creates in-memory factory instances only.
  const frame = [...document.querySelectorAll('iframe')].find(el => el.src.includes('godaxe-front'));
  const doc = frame ? frame.contentDocument : document;
  if (!doc) throw new Error('Open the same-origin designer through its normal host first.');
  const panel = [...doc.querySelectorAll('*')].map(el => el.__vue__)
    .find(vm => vm?.$options?.name === 'componentIndex' && vm.componentsList?.some(group => group.components?.length));
  const first = panel?.componentsList.flatMap(group => group.components || [])[0];
  const library = first?.library;
  if (!library?.components) throw new Error('This designer does not expose the expected 3.10.1 component registry.');
  const entries = Object.values(library.components).map((definition, index) => {
    const entry = {
      name: definition.name,
      qualifiedName: definition.qualifiedName,
      label: definition.label,
      categories: definition.categories,
      propertyKeys: Object.keys(definition.defaultValues?.props || {})
    };
    if (typeof definition.factory !== 'function') return {...entry, error: 'No native factory'};
    try {
      const node = definition.factory({
        name: definition.qualifiedName,
        instanceKey: `jxd_${index + 1}`,
        parentInstanceKey: 'jxd_0',
        label: definition.label
      }, null);
      return {...entry, instance: JSON.parse(JSON.stringify(node))};
    } catch (error) {
      return {...entry, error: error.message};
    }
  });
  return {
    adapter: 'GodAxe 3.10.1 component registry',
    scope: 'In-memory defaults; no insertion, save, publish or runtime verification',
    entries
  };
}
