export const DEVELOPMENT_TRAITS = Object.freeze({
  affective: [
    { id: 'punctuality', label: 'Punctuality' },
    { id: 'neatness', label: 'Neatness' },
    { id: 'honesty', label: 'Honesty' },
    { id: 'cooperation', label: 'Cooperation' },
    { id: 'self_control', label: 'Self-control' },
    { id: 'reliability', label: 'Reliability' },
    { id: 'politeness', label: 'Politeness' },
    { id: 'responsibility', label: 'Responsibility' },
  ],
  psychomotor: [
    { id: 'handwriting', label: 'Handwriting' },
    { id: 'drawing', label: 'Drawing and painting' },
    { id: 'crafts', label: 'Crafts' },
    { id: 'sports', label: 'Games/Sports' },
    { id: 'communication', label: 'Communication' },
    { id: 'creativity', label: 'Creativity' },
  ],
});

export const REPORT_TEMPLATE_TRAITS = Object.freeze({
  comingKings: {
    affective: ['punctuality', 'neatness', 'cooperation', 'responsibility'],
    psychomotor: ['handwriting', 'communication', 'sports', 'creativity'],
    labels: { sports: 'Sports' },
  },
  citadelDemo: {
    affective: ['punctuality', 'neatness', 'honesty', 'self_control', 'reliability', 'politeness'],
    psychomotor: ['handwriting', 'crafts', 'drawing', 'sports'],
  },
});

export const DEFAULT_DEVELOPMENT_SETTINGS = {
  ratingScale: [
    { score: 5, label: 'Excellent' },
    { score: 4, label: 'Very Good' },
    { score: 3, label: 'Good' },
    { score: 2, label: 'Fair' },
    { score: 1, label: 'Poor' },
  ],
  affectiveTraits: DEVELOPMENT_TRAITS.affective,
  psychomotorTraits: DEVELOPMENT_TRAITS.psychomotor,
};

export function mergeDevelopmentSettings(saved, templateId = 'comingKings') {
  const selected = REPORT_TEMPLATE_TRAITS[templateId] || REPORT_TEMPLATE_TRAITS.comingKings;
  const byId = group => new Map(DEVELOPMENT_TRAITS[group].map(item => [item.id, item]));
  return {
    ratingScale: saved?.ratingScale || DEFAULT_DEVELOPMENT_SETTINGS.ratingScale,
    affectiveTraits: selected.affective.map(id => byId('affective').get(id)).filter(Boolean),
    psychomotorTraits: selected.psychomotor.map(id => { const trait = byId('psychomotor').get(id); return trait ? { ...trait, label: selected.labels?.[id] || trait.label } : null; }).filter(Boolean),
  };
}

export function reportTemplateTraitIdForDesign(designId) {
  return ['classic-blue-sample', 'citadel-original-sample'].includes(designId) ? 'citadelDemo' : 'comingKings';
}
