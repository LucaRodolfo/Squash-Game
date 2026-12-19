declare const __COURT_FILES__: string[];

const names = {
  court_pro_glass: 'Pro Glass',
  court_club: 'Club Court',
  court_rooftop: 'Rooftop Night',
  court_meadow: 'Open Meadow',
};
export type Court = keyof typeof names;
export const availableCourts = (Object.keys(names) as Court[]).filter(id => __COURT_FILES__.includes(id + '.glb'));
export const COURTS = Object.fromEntries(availableCourts.map(id => [id, names[id]]));
export const defaultCourt = availableCourts[0];

export function isCourt(value: unknown): value is Court {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(COURTS, value);
}

export function resolveCourt(value: unknown): Court {
  const id = value === 'meadow' ? 'court_meadow' : value === 'neon' ? 'court_rooftop'
    : value === 'championship' ? 'court_pro_glass' : value;
  return isCourt(id) ? id : defaultCourt;
}
