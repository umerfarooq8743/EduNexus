import type { TransportDirection } from '@school/shared';

interface Named {
  id: string;
  name: string;
}
export interface LastLocation {
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  recordedAt: string;
}
export interface Vehicle {
  id: string;
  campusId: string;
  registrationNumber: string;
  description: string | null;
  capacity: number;
  driverName: string;
  driverPhone: string;
  driverLicense: string | null;
  insuranceExpiry: string | null;
  fitnessExpiry: string | null;
  isActive: boolean;
  campus: Named;
  routes: Named[];
  lastLocation: LastLocation | null;
}
export interface Stop {
  id: string;
  name: string;
  pickupTime: string | null;
  dropTime: string | null;
  fare: number;
  students: number;
}
export interface Route {
  id: string;
  campusId: string;
  name: string;
  vehicleId: string | null;
  isActive: boolean;
  campus: Named;
  vehicle: { id: string; registrationNumber: string; capacity: number; driverName: string; driverPhone: string; lastLocation: LastLocation | null } | null;
  stops: Stop[];
  seatsTaken: number;
}
export interface Allocation {
  id: string;
  direction: TransportDirection;
  fare: number;
  startDate: string;
  endDate: string | null;
  student: { id: string; admissionNumber: string; firstName: string; lastName: string };
  stop: { id: string; name: string; pickupTime: string | null; dropTime: string | null; route: Named };
}
export interface TransportSettings {
  feeHeadId: string | null;
  feeHeads: Named[];
}
