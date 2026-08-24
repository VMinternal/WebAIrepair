export enum AppointmentStatus {
  PENDING = 'pending',          // Newly created, pending processing
  ASSIGNED = 'assigned',        // Technician assigned
  IN_PROGRESS = 'in_progress',   // Currently under inspection/repair
  WAITING_PARTS = 'waiting_parts', // Waiting for replacement parts.
  COMPLETED = 'completed',      // Repairs completed.
  CANCELLED = 'cancelled',      // Schedule cancelled
}