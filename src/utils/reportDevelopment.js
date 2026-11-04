export const DEFAULT_DEVELOPMENT_SETTINGS = {
  ratingScale: [
    { score: 5, label: 'Excellent' },
    { score: 4, label: 'Very Good' },
    { score: 3, label: 'Good' },
    { score: 2, label: 'Fair' },
    { score: 1, label: 'Poor' },
  ],
  affectiveTraits: [
    { id: 'punctuality', label: 'Punctuality' },
    { id: 'neatness', label: 'Neatness' },
    { id: 'honesty', label: 'Honesty' },
    { id: 'obedience', label: 'Obedience' },
    { id: 'attentiveness', label: 'Attentiveness' },
    { id: 'perseverance', label: 'Perseverance' },
    { id: 'cooperation', label: 'Cooperation' },
    { id: 'self_control', label: 'Self-control' },
    { id: 'leadership', label: 'Leadership' },
  ],
  psychomotorTraits: [
    { id: 'handwriting', label: 'Handwriting' },
    { id: 'drawing', label: 'Drawing and painting' },
    { id: 'sports', label: 'Sports' },
    { id: 'handwork', label: 'Handwork' },
    { id: 'verbal_expression', label: 'Verbal expression' },
    { id: 'coordination', label: 'Physical coordination' },
  ],
};

export function mergeDevelopmentSettings(saved) {
  return {
    ratingScale: saved?.ratingScale || DEFAULT_DEVELOPMENT_SETTINGS.ratingScale,
    affectiveTraits: saved?.affectiveTraits || DEFAULT_DEVELOPMENT_SETTINGS.affectiveTraits,
    psychomotorTraits: saved?.psychomotorTraits || DEFAULT_DEVELOPMENT_SETTINGS.psychomotorTraits,
  };
}
