// Which car builder a car uses. The modern batched model (car-models.js) is the default;
// a spec with look: 'classic' (Kestrel R) uses the classic procedural car from the Oct build
// (vehicle-classic.js). Hover cars always use the modern model: the classic design has wheels.
import { buildClassicVehicle } from './vehicle-classic.js';
import { buildCarModel } from './car-models.js';
import { addLampLights } from './car-lights.js';
export const usesClassicBody = spec => spec.look === 'classic' && spec.body?.profile !== 'hover';
export function buildVehicle(car) {
  if (usesClassicBody(car.spec)) buildClassicVehicle(car); else buildCarModel(car);
  addLampLights(car);
}
