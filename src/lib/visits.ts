// src/lib/visits.ts
// Person / employment resolution shared by every registration path.
// Owner rule (25-11-2026): within a client, one Emp Code always means exactly one person.
// A returning employee is linked to the same person (same UHID); a different person
// reusing an existing Emp Code is rejected.
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { Tx } from "@/db";
import { clientEmployees, employees, persons } from "@/db/schema";
import { namesCompatible, normalizeName, phoneKey } from "@/lib/persons";
import { ValidationError } from "@/lib/action-errors";

export interface IdentityInput {
  clientId: string;
  campId: string;
  empCode: string;
  fullName: string;
  gender?: string | null;
  phone?: string | null;
  email?: string | null;
  dob?: string | null;
  bloodGroup?: string | null;
  agencyId?: string | null;
  department?: string | null;
  designation?: string | null;
}

export interface ResolvedIdentity {
  personId: string;
  clientEmployeeId: string;
  personUhid: string | null;
  returning: boolean;
}

export function newPersonRow(input: IdentityInput) {
  return {
    id: `psn_${nanoid(12)}`,
    fullName: input.fullName,
    dob: input.dob ?? null,
    gender: input.gender ?? null,
    phone: input.phone ?? null,
    email: input.email ?? null,
    bloodGroup: input.bloodGroup ?? null,
    nameKey: normalizeName(input.fullName),
    phoneKey: phoneKey(input.phone),
  };
}

/**
 * Finds the person behind (client, empCode) or creates person + employment.
 * Throws ValidationError if the Emp Code belongs to a different person, or if this person
 * is already registered in this camp.
 */
export async function resolveIdentity(tx: Tx, input: IdentityInput): Promise<ResolvedIdentity> {
  const existing = (
    await tx
      .select({
        employmentId: clientEmployees.id,
        personId: persons.id,
        personName: persons.fullName,
        personUhid: persons.uhid,
      })
      .from(clientEmployees)
      .innerJoin(persons, eq(clientEmployees.personId, persons.id))
      .where(and(eq(clientEmployees.clientId, input.clientId), eq(clientEmployees.empCode, input.empCode)))
      .limit(1)
  )[0];

  if (existing) {
    if (!namesCompatible(existing.personName, input.fullName)) {
      throw new ValidationError(
        `Emp Code ${input.empCode} already belongs to "${existing.personName}" at this client. ` +
          "One Emp Code can only belong to one person. Check the code or the name."
      );
    }
    const already = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.campId, input.campId), eq(employees.personId, existing.personId)))
      .limit(1);
    if (already.length) throw new ValidationError(`${existing.personName} is already registered in this camp.`);

    await tx
      .update(clientEmployees)
      .set({
        ...(input.agencyId ? { agencyId: input.agencyId } : {}),
        ...(input.department ? { department: input.department } : {}),
        ...(input.designation ? { designation: input.designation } : {}),
        updatedAt: new Date(),
      })
      .where(eq(clientEmployees.id, existing.employmentId));

    return {
      personId: existing.personId,
      clientEmployeeId: existing.employmentId,
      personUhid: existing.personUhid,
      returning: true,
    };
  }

  const person = newPersonRow(input);
  await tx.insert(persons).values(person);
  const employmentId = `cem_${nanoid(12)}`;
  await tx.insert(clientEmployees).values({
    id: employmentId,
    personId: person.id,
    clientId: input.clientId,
    empCode: input.empCode,
    agencyId: input.agencyId ?? null,
    department: input.department ?? null,
    designation: input.designation ?? null,
  });
  return { personId: person.id, clientEmployeeId: employmentId, personUhid: null, returning: false };
}
