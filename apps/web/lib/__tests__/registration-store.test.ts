import { describe, it, expect, beforeEach, vi } from "vitest";
import { schema } from "@quagga/db";
import { dbMock } from "@/test/db-mock";

vi.mock("../db", async () => (await import("@/test/db-mock")).dbModuleMock());

const {
  EDITABLE_STATUSES,
  isEditableStatus,
  getRegistration,
  getRegistrationCampContext,
  getSectionReviews,
  listSuppliersForPicker,
  getDeclaredSupplierIds,
  getDeclaredSuppliers,
  saveRegistrationDraft,
  applyCampAction,
  carryForwardRegistration,
  listPastRegistrations,
  getPastRegistration,
  getRegistrationComparison,
  getCampPlacement,
} = await import("../registration-store");

const GROUP = "11111111-1111-4111-8111-111111111111";
const EDITION = "eeeeeeee-0000-4000-8000-000000000000";
const REGISTRATION = "77777777-7777-4777-8777-777777777777";
const VIEWER = "aaaaaaaa-0000-4000-8000-000000000001";

/** The sections the submit gate actually requires — Form 1's four, not all
 * six. Requiring a September applicant to declare their January answers would
 * be an unanswerable form, so `isSubmittable` gates on these. */
const SUBMITTABLE_SECTIONS = [
  "identity",
  "lnt",
  "participation",
  "suppliers_commerce",
];

/** A `registrations` row as `select()` returns it — only the columns the code
 * under test reads matter. */
function registration(overrides: Record<string, unknown> = {}) {
  return {
    id: REGISTRATION,
    groupId: GROUP,
    editionId: EDITION,
    status: "draft",
    completedSections: SUBMITTABLE_SECTIONS,
    decisionReason: null,
    submittedAt: null,
    ...overrides,
  };
}

/** Every field the wizard autosaves. Values are irrelevant to the decisions
 * under test; completeness is computed from them by @quagga/core. */
function values(overrides: Record<string, unknown> = {}) {
  return {
    campDescription: "Tea, all night.",
    s1ContactEmail: null,
    s1AltContactName: null,
    s1AltContactPhone: null,
    s1AltContactEmail: null,
    s2LntPlan: null,
    s2LntLeadName: null,
    s2LntLeadPhone: null,
    s2LntLeadEmail: null,
    s3ParticipationPlan: null,
    s3OperatingHours: [],
    s3ScheduleDetail: null,
    s3GiftingFood: null,
    s4ExpectedPopulation: null,
    s4FirstArrivalDate: null,
    s4AreaDimensions: null,
    s4LayoutUploadUrls: [],
    s4HasGenerator: null,
    s4HasFire: null,
    s4FireKinds: [],
    s4HasGasOrFuel: null,
    s5AmplifiedMusic: null,
    s5SoundPlan: null,
    s5PlacementFirstChoice: null,
    s5PlacementSecondChoice: null,
    s5NeighbourRequest: null,
    s5FamilyFriendly: null,
    s6SuppliersNote: null,
    s6PaidPerformers: null,
    s6FeeStructure: null,
    s6ExpectedBudgetZar: null,
    s6PlugAndPlayAck: null,
    supplierIds: [],
    ...overrides,
  };
}

beforeEach(() => {
  dbMock.reset();
});

describe("isEditableStatus — the editable-status state machine", () => {
  it("is true for exactly draft and changes_requested", () => {
    expect(EDITABLE_STATUSES).toEqual(["draft", "changes_requested"]);
    expect(isEditableStatus("draft")).toBe(true);
    expect(isEditableStatus("changes_requested")).toBe(true);
  });

  it("is FALSE once AfrikaBurn holds it — submitted, under review, approved, rejected", () => {
    // Editing while the org is reading it would mean the decision is made about
    // text that no longer exists.
    for (const status of [
      "submitted",
      "under_review",
      "approved",
      "rejected",
      "withdrawn",
    ] as const) {
      expect(isEditableStatus(status)).toBe(false);
    }
  });
});

describe("applyCampAction — the decision_reason invariant", () => {
  it("CLEARS decision_reason when a camp moves out of changes_requested", async () => {
    // The reviewer's words belong to the state they were said about. Carried
    // into `submitted`, "your LNT section needs more detail" sat under
    // "Submitted — awaiting review", reading as though AfrikaBurn were still
    // asking — a migration already got this wrong against real data.
    //
    // Proved on the WRITTEN VALUE, not on the source text.
    dbMock.queue(
      [
        registration({
          status: "changes_requested",
          decisionReason: "Your LNT section needs more detail.",
        }),
      ],
      /* the compare-and-set … returning */ [{ id: REGISTRATION }],
    );

    expect(
      await applyCampAction({
        groupId: GROUP,
        editionId: EDITION,
        action: "resubmit",
      }),
    ).toEqual({ ok: true, status: "submitted", registrationId: REGISTRATION });

    const set = dbMock.onlyQuery("update").arg("set") as Record<
      string,
      unknown
    >;
    expect(set.decisionReason).toBeNull();
    expect(set.status).toBe("submitted");
    expect(set.submittedAt).toBeInstanceOf(Date);
  });

  it("clears it on a WITHDRAWAL too, which stamps no submittedAt", async () => {
    dbMock.queue(
      [
        registration({
          status: "submitted",
          decisionReason: "Something the reviewer said.",
        }),
      ],
      [{ id: REGISTRATION }],
    );

    expect(
      await applyCampAction({
        groupId: GROUP,
        editionId: EDITION,
        action: "withdraw",
      }),
    ).toMatchObject({ ok: true, status: "withdrawn" });

    const set = dbMock.onlyQuery("update").arg("set") as Record<
      string,
      unknown
    >;
    expect(set.decisionReason).toBeNull();
    expect(set).not.toHaveProperty("submittedAt");
  });

  it("REFUSES a transition the current status does not permit", async () => {
    dbMock.queue([registration({ status: "approved" })]);

    const result = await applyCampAction({
      groupId: GROUP,
      editionId: EDITION,
      action: "submit",
    });
    expect(result.ok).toBe(false);
    expect(dbMock.queriesOfKind("update")).toHaveLength(0);
  });

  it("REFUSES a submit with sections still incomplete", async () => {
    dbMock.queue([registration({ completedSections: ["identity", "lnt"] })]);

    expect(
      await applyCampAction({
        groupId: GROUP,
        editionId: EDITION,
        action: "submit",
      }),
    ).toEqual({
      ok: false,
      error: "Complete all six sections before submitting.",
    });
    expect(dbMock.queriesOfKind("update")).toHaveLength(0);
  });

  it("REFUSES when there is no registration to update", async () => {
    dbMock.queue([]);

    expect(
      await applyCampAction({
        groupId: GROUP,
        editionId: EDITION,
        action: "submit",
      }),
    ).toEqual({ ok: false, error: "There's no registration to update yet." });
  });

  it("reports the TOCTOU loss rather than accepting it as a success", async () => {
    // The camp's page may have been open for an hour. Without re-checking the
    // status in the WHERE, a lead on a stale page could resubmit a registration
    // AfrikaBurn had meanwhile REJECTED. Zero rows updated is reported back.
    dbMock.queue([registration()], /* nothing matched */ []);

    expect(
      await applyCampAction({
        groupId: GROUP,
        editionId: EDITION,
        action: "submit",
      }),
    ).toEqual({
      ok: false,
      error:
        "This registration changed since you opened it — reload and try again.",
    });
  });
});

describe("applyCampAction — a submit pins the camp layout", () => {
  const LAYOUT = "1a1a1a1a-0000-4000-8000-000000000001";

  it("pins in the SAME transaction, stamped with the same submitted_at", async () => {
    // AfrikaBurn must never see a submission without the plan sent with it,
    // nor a plan from a submission that lost the compare-and-set.
    dbMock.queue(
      [registration()],
      /* the compare-and-set … returning */ [{ id: REGISTRATION }],
      /* the layout, FOR SHARE */ [{ id: LAYOUT, version: 7, document: {} }],
    );
    expect(
      await applyCampAction({
        groupId: GROUP,
        editionId: EDITION,
        action: "submit",
        actorUserId: VIEWER,
      }),
    ).toMatchObject({ ok: true, status: "submitted" });

    expect(dbMock.transactions).toBe(1);
    const set = dbMock.onlyQuery("update").arg("set") as { submittedAt: Date };
    expect(dbMock.onlyQuery("update").tx).toBe(true);
    const snapshot = dbMock.writesTo(schema.campLayoutSnapshots)[0]!;
    expect(snapshot.tx).toBe(true);
    expect(snapshot.arg("values")).toMatchObject({
      registrationId: REGISTRATION,
      version: 7,
      registrationSubmittedAt: set.submittedAt,
      pinnedByUserId: VIEWER,
    });
  });

  it("a layout drawn since the last autosave completes section 4 on the submitted record", async () => {
    dbMock.queue(
      [
        registration({
          s4ExpectedPopulation: 45,
          s4FirstArrivalDate: "2027-04-24",
          s4AreaDimensions: null,
          s4HasGenerator: false,
          s4HasFire: false,
          s4FireKinds: [],
          s4HasGasOrFuel: false,
        }),
      ],
      [{ id: REGISTRATION }],
      [{ id: LAYOUT, version: 7, document: {} }],
    );
    await applyCampAction({
      groupId: GROUP,
      editionId: EDITION,
      action: "submit",
    });
    const refresh = dbMock
      .writesTo(schema.registrations)
      .filter((q) => q.kind === "update")[1]!;
    expect(refresh.tx).toBe(true);
    expect(refresh.arg("set")).toEqual({
      completedSections: [
        "identity",
        "lnt",
        "participation",
        "size_logistics",
        "suppliers_commerce",
      ],
    });
  });

  it("a resubmit pins again — append-only", async () => {
    dbMock.queue(
      [registration({ status: "changes_requested" })],
      [{ id: REGISTRATION }],
      [{ id: LAYOUT, version: 9, document: {} }],
    );
    await applyCampAction({
      groupId: GROUP,
      editionId: EDITION,
      action: "resubmit",
    });
    expect(dbMock.writesTo(schema.campLayoutSnapshots)).toHaveLength(1);
    expect(dbMock.writesTo(schema.campLayoutSnapshots)[0]!.kind).toBe("insert");
  });

  it("pins nothing when the compare-and-set loses", async () => {
    dbMock.queue([registration()], /* nothing matched */ []);
    expect(
      (
        await applyCampAction({
          groupId: GROUP,
          editionId: EDITION,
          action: "submit",
        })
      ).ok,
    ).toBe(false);
    expect(dbMock.writesTo(schema.campLayoutSnapshots)).toHaveLength(0);
    expect(dbMock.queriesTouching(schema.campLayouts)).toHaveLength(0);
  });

  it("never pins on a withdrawal", async () => {
    dbMock.queue(
      [registration({ status: "submitted" })],
      [{ id: REGISTRATION }],
    );
    await applyCampAction({
      groupId: GROUP,
      editionId: EDITION,
      action: "withdraw",
    });
    expect(dbMock.transactions).toBe(0);
    expect(dbMock.queriesTouching(schema.campLayouts)).toHaveLength(0);
  });
});

describe("saveRegistrationDraft", () => {
  it("REFUSES to write once the status is no longer editable", async () => {
    dbMock.queue([registration({ status: "under_review" })]);

    expect(
      await saveRegistrationDraft({
        group: { id: GROUP, name: "Mad Hatters" },
        editionId: EDITION,
        values: values(),
      }),
    ).toEqual({
      ok: false,
      error: "This registration is locked while AfrikaBurn reviews it.",
    });
    expect(dbMock.transactions).toBe(0);
  });

  it("creates the row on first save, with the description on the GROUP", async () => {
    dbMock.queue(
      /* no registration yet */ [],
      /* the group description write */ [],
      /* the insert … returning */ [{ id: REGISTRATION }],
      /* the declarations delete */ [],
    );

    const result = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values(),
    });
    expect(result).toMatchObject({ ok: true, created: true });

    expect(dbMock.writesTo(schema.groups)[0]!.arg("set")).toMatchObject({
      description: "Tea, all night.",
    });
    // The description write, the upsert and the declaration replace commit
    // together — a failure between the delete and the insert would leave the
    // registration with NO supplier declarations at all.
    expect(dbMock.transactions).toBe(1);
    expect(dbMock.writesTo(schema.registrations)[0]!.tx).toBe(true);
  });

  it("never writes the old Work Access Pass count, on insert or update (feature-source epic #53)", async () => {
    // Passes are asked on the Passes page once AfrikaBurn opens requests
    // (docs/specifications/09-work-access-pass-requests.md). A stale tab still posting the old field must not
    // write it — and an UPDATE must not null out a value an earlier form
    // wrote, which the org shows as "Asked at registration: N".
    dbMock.queue([], [], [{ id: REGISTRATION }], []);
    await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({ s4WorkAccessPasses: 7 }),
    });
    expect(
      dbMock.writesTo(schema.registrations)[0]!.arg("values"),
    ).not.toHaveProperty("s4WorkAccessPasses");

    dbMock.reset();
    dbMock.queue([registration()], /* no layout drawn */ [], [], [], []);
    await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({ s4WorkAccessPasses: 7 }),
    });
    expect(
      dbMock.writesTo(schema.registrations)[0]!.arg("set"),
    ).not.toHaveProperty("s4WorkAccessPasses");
  });

  it("recomputes completedSections server-side rather than trusting the client", async () => {
    dbMock.queue([], [], [{ id: REGISTRATION }], []);

    const result = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values(),
    });
    if (!result.ok) throw new Error("expected a successful save");

    // Nothing was filled in, so nothing is complete — whatever the wizard
    // believed.
    expect(result.completedSections).not.toContain("lnt");
    const written = dbMock.writesTo(schema.registrations)[0]!.arg("values") as {
      completedSections: string[];
    };
    expect(written.completedSections).toEqual(result.completedSections);
  });

  it("a drawn layout makes the area dimensions optional (Spec 12)", async () => {
    const s4 = {
      s4ExpectedPopulation: 45,
      s4FirstArrivalDate: "2027-04-24",
      s4HasGenerator: false,
      s4HasFire: false,
      s4HasGasOrFuel: false,
    };
    // No layout: blank dimensions leave section 4 incomplete.
    dbMock.queue([registration()], /* no layout */ [], [], [], []);
    const without = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values(s4),
    });
    if (!without.ok) throw new Error("expected a successful save");
    expect(without.completedSections).not.toContain("size_logistics");
    expect(dbMock.queriesTouching(schema.campLayouts)).toHaveLength(1);

    // A layout drawn: the same answers complete it, and the free-text column
    // is never written for the camp.
    dbMock.reset();
    dbMock.queue([registration()], [{ id: "layout-1" }], [], [], []);
    const withLayout = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values(s4),
    });
    if (!withLayout.ok) throw new Error("expected a successful save");
    expect(withLayout.completedSections).toContain("size_logistics");
    const set = dbMock.writesTo(schema.registrations)[0]!.arg("set") as {
      completedSections: string[];
      s4AreaDimensions: string | null;
    };
    expect(set.completedSections).toContain("size_logistics");
    expect(set.s4AreaDimensions).toBeNull();
  });

  it("section 4 needs the three safety gates (Spec 17)", async () => {
    const s4 = {
      s4ExpectedPopulation: 45,
      s4FirstArrivalDate: "2027-04-24",
      s4AreaDimensions: "30m x 25m",
    };
    // Everything but the gates: in progress.
    dbMock.queue([registration()], /* no layout */ [], [], [], []);
    const without = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values(s4),
    });
    if (!without.ok) throw new Error("expected a successful save");
    expect(without.completedSections).not.toContain("size_logistics");

    // Fire yes with no kind: still in progress.
    dbMock.reset();
    dbMock.queue([registration()], [], [], [], []);
    const noKinds = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({
        ...s4,
        s4HasGenerator: true,
        s4HasFire: true,
        s4FireKinds: [],
        s4HasGasOrFuel: true,
      }),
    });
    if (!noKinds.ok) throw new Error("expected a successful save");
    expect(noKinds.completedSections).not.toContain("size_logistics");

    // All three answered, a kind ticked: complete, and the columns written.
    dbMock.reset();
    dbMock.queue([registration()], [], [], []);
    const done = await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({
        ...s4,
        s4HasGenerator: true,
        s4HasFire: true,
        s4FireKinds: ["braai_brazier"],
        s4HasGasOrFuel: false,
      }),
    });
    if (!done.ok) throw new Error("expected a successful save");
    expect(done.completedSections).toContain("size_logistics");
    const set = dbMock.writesTo(schema.registrations)[0]!.arg("set") as Record<
      string,
      unknown
    >;
    expect(set).toMatchObject({
      s4HasGenerator: true,
      s4HasFire: true,
      s4FireKinds: ["braai_brazier"],
      s4HasGasOrFuel: false,
    });
  });

  it("answering fire No clears the kinds it had", async () => {
    dbMock.queue([registration()], [], [], [], []);
    await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({ s4HasFire: false, s4FireKinds: ["fire_pit"] }),
    });
    const set = dbMock.writesTo(schema.registrations)[0]!.arg("set") as Record<
      string,
      unknown
    >;
    expect(set.s4HasFire).toBe(false);
    expect(set.s4FireKinds).toEqual([]);
  });

  it("throws rather than half-saving when the insert returns no row", async () => {
    dbMock.queue([], [], /* returning nothing */ []);

    await expect(
      saveRegistrationDraft({
        group: { id: GROUP, name: "Mad Hatters" },
        editionId: EDITION,
        values: values(),
      }),
    ).rejects.toThrow("Could not start the registration.");
  });

  it("DROPS a suspended supplier posted straight at the write boundary", async () => {
    // The picker hides suspended suppliers, but the client is never trusted: a
    // camp admin could POST the id directly.
    dbMock.queue(
      [registration()],
      /* no layout drawn */ [],
      /* the group description write */ [],
      /* the registration update */ [],
      /* the declarations delete */ [],
      /* standing re-check */ [
        { id: "sup-good", standing: "good" },
        { id: "sup-bad", standing: "suspended" },
      ],
      /* the declarations insert */ [],
    );

    await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({ supplierIds: ["sup-good", "sup-bad", "sup-good"] }),
    });

    const insert = dbMock
      .writesTo(schema.supplierDeclarations)
      .find((q) => q.kind === "insert")!;
    // De-duplicated AND filtered.
    expect(insert.arg("values")).toEqual([
      { registrationId: REGISTRATION, supplierId: "sup-good" },
    ]);
  });

  it("issues no declaration insert when every posted supplier is ineligible", async () => {
    dbMock.queue(
      [registration()],
      /* no layout drawn */ [],
      [],
      [],
      [],
      [{ id: "sup-bad", standing: "suspended" }],
    );

    await saveRegistrationDraft({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      values: values({ supplierIds: ["sup-bad"] }),
    });

    expect(
      dbMock
        .writesTo(schema.supplierDeclarations)
        .filter((q) => q.kind === "insert"),
    ).toHaveLength(0);
  });
});

describe("getCampPlacement (epic #48)", () => {
  it("reads ONLY the camp code and erf — nothing else of the registration", async () => {
    dbMock.queue([{ campCode: "MAH", erf: "K12" }]);
    expect(await getCampPlacement(GROUP, EDITION)).toEqual({
      campCode: "MAH",
      erf: "K12",
      placementAllocated: true,
    });
    const select = dbMock.onlyQuery("select");
    expect(Object.keys(select.arg("select") as object).sort()).toEqual([
      "campCode",
      "erf",
    ]);
    expect(select.arg("from")).toBe(schema.registrations);
  });

  it("is null before a registration exists, and when nothing is assigned", async () => {
    dbMock.queue([]);
    expect(await getCampPlacement(GROUP, EDITION)).toBeNull();
    dbMock.queue([{ campCode: null, erf: null }]);
    expect(await getCampPlacement(GROUP, EDITION)).toBeNull();
  });

  it("a camp code without an erf is not an allocated placement", async () => {
    dbMock.queue([{ campCode: "MAH", erf: null }]);
    expect((await getCampPlacement(GROUP, EDITION))?.placementAllocated).toBe(
      false,
    );
  });
});

describe("the read helpers", () => {
  it("getRegistration is null when the camp has not started one", async () => {
    dbMock.queue([]);
    expect(await getRegistration(GROUP, EDITION)).toBeNull();
  });

  it("getRegistrationCampContext is null for an unknown slug and for the org group", async () => {
    dbMock.queue([]);
    expect(
      await getRegistrationCampContext("nope", VIEWER, {
        id: EDITION,
        year: 2027,
        name: "AfrikaBurn 2027",
      }),
    ).toBeNull();

    dbMock.reset();
    dbMock.queue([
      {
        id: "org",
        name: "AfrikaBurn",
        slug: "afrikaburn",
        description: null,
        kind: "org",
      },
    ]);
    expect(
      await getRegistrationCampContext("afrikaburn", VIEWER, {
        id: EDITION,
        year: 2027,
        name: "AfrikaBurn 2027",
      }),
    ).toBeNull();
  });

  it("getRegistrationCampContext skips the membership read for a signed-out visitor", async () => {
    dbMock.queue([
      {
        id: GROUP,
        name: "Mad Hatters",
        slug: "mad-hatters",
        description: null,
        kind: "project",
      },
    ]);

    const context = await getRegistrationCampContext("mad-hatters", null, {
      id: EDITION,
      year: 2027,
      name: "AfrikaBurn 2027",
    });
    expect(context?.role).toBeNull();
    expect(dbMock.queries).toHaveLength(1);
  });

  it("getSectionReviews returns an empty list rather than null when there are none", async () => {
    dbMock.queue([]);
    expect(await getSectionReviews(REGISTRATION, EDITION)).toEqual([]);
    // No reply or author lookup was issued for an empty thread list.
    expect(dbMock.queries).toHaveLength(1);
  });

  it("getSectionReviews collapses an ORG author to AfrikaBurn and names a camp member", async () => {
    // The review team speaks as one; a camp member speaks as their handle.
    const createdAt = new Date("2026-08-01");
    dbMock.queue(
      [
        {
          id: "rev-1",
          sectionKey: "s2",
          status: "changes_requested",
          comment: "More LNT detail please.",
          createdAt,
        },
      ],
      [
        {
          id: "rep-1",
          reviewId: "rev-1",
          authorUserId: "org-user",
          body: "Have a look now.",
          createdAt,
        },
        {
          id: "rep-2",
          reviewId: "rev-1",
          authorUserId: VIEWER,
          body: "Updated.",
          createdAt,
        },
        {
          id: "rep-3",
          reviewId: "rev-1",
          authorUserId: null,
          body: "Anonymous.",
          createdAt,
        },
      ],
      /* the author usernames */ [
        { userId: VIEWER, username: "alice", sanitizedAt: null },
        { userId: "org-user", username: "reviewer", sanitizedAt: null },
      ],
      /* the org group */ [{ id: "org" }],
      /* which of them are org staff */ [{ userId: "org-user" }],
    );

    const [review] = await getSectionReviews(REGISTRATION, EDITION);
    expect(review!.replies.map((r) => [r.authorName, r.isOrg])).toEqual([
      ["AfrikaBurn", true],
      ["alice", false],
      ["A camp member", false],
    ]);
  });

  it("listSuppliersForPicker EXCLUDES suspended suppliers", async () => {
    dbMock.queue([
      {
        id: "s-1",
        name: "Bakkie Hire",
        services: "Vehicles",
        standing: "good",
        steps: null,
      },
      {
        id: "s-2",
        name: "LosKop Catering",
        services: "Food",
        standing: "suspended",
        steps: {},
      },
      {
        id: "s-3",
        name: "Watch Co",
        services: "Gear",
        standing: "watch",
        steps: {},
      },
    ]);

    const options = await listSuppliersForPicker(EDITION);
    expect(options.map((o) => o.id)).toEqual(["s-1", "s-3"]);
    // `watch` standing renders as a subtle caution rather than being hidden.
    expect(options.find((o) => o.id === "s-3")!.caution).toBe(true);
    expect(options[0]!.onboardingComplete).toBe(false);
  });

  it("getDeclaredSupplierIds and getDeclaredSuppliers agree on an empty declaration", async () => {
    dbMock.queue([]);
    expect(await getDeclaredSupplierIds(REGISTRATION)).toEqual([]);

    dbMock.reset();
    dbMock.queue([]);
    expect(await getDeclaredSuppliers(REGISTRATION)).toEqual([]);
  });

  it("getDeclaredSuppliers still names a supplier that has SINCE been suspended", async () => {
    // The declaration is a record of what the camp submitted. Filtering it
    // through the picker made a declared supplier silently vanish from the
    // camp's own submitted answers the moment AfrikaBurn suspended them.
    dbMock.queue([
      { id: "s-2", name: "LosKop Catering", standing: "suspended" },
    ]);

    expect(await getDeclaredSuppliers(REGISTRATION)).toEqual([
      { id: "s-2", name: "LosKop Catering", standing: "suspended" },
    ]);
  });
});

describe("carryForwardRegistration — previous-year duplication", () => {
  const PRIOR_REGISTRATION = "99999999-9999-4999-8999-999999999999";
  const PRIOR_EDITION = "dddddddd-0000-4000-8000-000000000000";

  /** What `findCarryForwardSource` returns. */
  function source() {
    return {
      registrationId: PRIOR_REGISTRATION,
      editionId: PRIOR_EDITION,
      editionYear: 2026,
      editionName: "AfrikaBurn 2026",
      status: "approved",
    };
  }

  /** Last year's answers, as the row select returns them. */
  function prior(overrides: Record<string, unknown> = {}) {
    return {
      id: PRIOR_REGISTRATION,
      groupId: GROUP,
      editionId: PRIOR_EDITION,
      s2LntPlan: "Sweep the grid daily.",
      s3ParticipationPlan: "Tea at dawn.",
      s4ExpectedPopulation: 42,
      s5PlacementFirstChoice: "Mid-city (3ish–9ish roads)",
      // The four that must never carry.
      s4FirstArrivalDate: "2026-04-20",
      s4LayoutUploadUrls: ["https://blob.example/layout-2026.pdf"],
      s6PlugAndPlayAck: true,
      grantsInterest: true,
      ...overrides,
    };
  }

  it("seeds a fresh draft from last year's Form 1 answers", async () => {
    dbMock.queue(
      [source()], // findCarryForwardSource
      [prior()], // the prior row
      [], // inside the transaction: nothing for this edition yet
      [{ id: REGISTRATION }], // the insert's returning()
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(true);
    const insert = dbMock.queriesOfKind("insert").at(-1);
    const written = insert?.arg("values") as Record<string, unknown>;

    expect(written.s2LntPlan).toBe("Sweep the grid daily.");
    expect(written.s3ParticipationPlan).toBe("Tea at dawn.");
    expect(written.carriedForwardFromId).toBe(PRIOR_REGISTRATION);
    expect(written.carriedForwardAt).toBeInstanceOf(Date);
    expect(written.status).toBe("draft");
  });

  it("leaves every Form 2 answer empty — placement and layout are new each year", async () => {
    dbMock.queue([source()], [prior()], [], [{ id: REGISTRATION }]);

    await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    const written = dbMock
      .queriesOfKind("insert")
      .at(-1)
      ?.arg("values") as Record<string, unknown>;

    for (const field of [
      "s4ExpectedPopulation",
      "s4FirstArrivalDate",
      "s4AreaDimensions",
      "s4LayoutUploadUrls",
      "s5PlacementFirstChoice",
      "s5AmplifiedMusic",
      // Form 1, but consent and grant intent are still given fresh.
      "s6PlugAndPlayAck",
      "grantsInterest",
    ]) {
      expect(written, `${field} must not carry`).not.toHaveProperty(field);
    }
  });

  it("marks NO section complete — pre-filled is not answered", async () => {
    // The rule this exists for (Ryan, 12 Aug 2026): a returning camp still makes
    // a new proposal. `completed_sections` is what the submit gate reads, so
    // recomputing it from the carried text would let a camp carry forward and
    // submit in the same breath — last year's proposal with this year's date on
    // it.
    dbMock.queue(
      [source()],
      [prior({ s1ContactEmail: "leads@madhatters.example" })],
      [],
      [{ id: REGISTRATION }],
    );

    await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    const written = dbMock
      .queriesOfKind("insert")
      .at(-1)
      ?.arg("values") as Record<string, unknown>;
    expect(written.completedSections).toEqual([]);
  });

  it("clears progress on an existing draft it carries into", async () => {
    dbMock.queue(
      [source()],
      [prior()],
      [registration({ s2LntPlan: null })],
      [{ id: REGISTRATION }],
    );

    await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    const written = dbMock.queriesOfKind("update").at(-1)?.arg("set") as Record<
      string,
      unknown
    >;
    expect(written.completedSections).toEqual([]);
  });

  it("fills only what this year's draft has left blank", async () => {
    dbMock.queue(
      [source()],
      [prior()],
      // This year the camp already wrote its own participation plan.
      [
        registration({
          s3ParticipationPlan: "Something completely different.",
          s2LntPlan: null,
        }),
      ],
      [{ id: REGISTRATION }],
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(true);
    const written = dbMock.queriesOfKind("update").at(-1)?.arg("set") as Record<
      string,
      unknown
    >;

    // The blank one is filled…
    expect(written.s2LntPlan).toBe("Sweep the grid daily.");
    // …and what the camp already typed is left exactly alone.
    expect(written).not.toHaveProperty("s3ParticipationPlan");
  });

  it("refuses once the registration is with a reviewer", async () => {
    dbMock.queue(
      [source()],
      [prior()],
      [registration({ status: "under_review" })],
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result).toEqual({
      ok: false,
      error: "This registration is locked while AfrikaBurn reviews it.",
    });
  });

  it("declines rather than clobbering when an autosave wins the race", async () => {
    // The regression: the row was read, the patch decided against it, and the
    // update issued unconditionally. An autosave landing in that window would
    // have its freshly-typed text replaced by last year's, and its
    // completed_sections reset to []. The UPDATE now re-asserts the two facts
    // the patch rested on, so a lost race writes nothing.
    dbMock.queue(
      [source()],
      [prior()],
      [registration({ s2LntPlan: null })],
      /* the compare-and-set matched no row */ [],
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/reload and try again/);
  });

  it("declines when another writer created this edition's draft first", async () => {
    dbMock.queue(
      [source()],
      [prior()],
      [], // nothing when we looked…
      [], // …but the insert hit the (group, edition) unique index
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/reload and try again/);
  });

  it("refuses to carry forward twice", async () => {
    dbMock.queue(
      [source()],
      [prior()],
      [registration({ carriedForwardAt: new Date("2026-08-12") })],
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/already been brought across/);
  });

  it("refuses a first-time camp with nothing to carry", async () => {
    dbMock.queue([]); // findCarryForwardSource finds nothing

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/earlier registration/);
  });

  it("refuses when every carryable field is already answered", async () => {
    dbMock.queue(
      [source()],
      [prior()],
      [
        // Every Form 1 field the prior row could fill is already answered.
        // Form 2 fields are irrelevant here — they never carry.
        registration({
          s2LntPlan: "Already written.",
          s3ParticipationPlan: "Already written.",
        }),
      ],
    );

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/nothing to bring across/);
  });
});

describe("carryForwardRegistration — a CHOSEN source (PREVYR-014)", () => {
  const OLDER_REGISTRATION = "88888888-8888-4888-8888-888888888888";
  const OLDER_EDITION = "cccccccc-0000-4000-8000-000000000000";
  const OTHER_CAMP = "22222222-2222-4222-8222-222222222222";

  /** What `loadChosenSource`'s joined select returns. */
  function chosen(overrides: Record<string, unknown> = {}, editionYear = 2024) {
    return {
      row: {
        id: OLDER_REGISTRATION,
        groupId: GROUP,
        editionId: OLDER_EDITION,
        status: "approved",
        submittedAt: new Date("2024-01-10"),
        completedSections: SUBMITTABLE_SECTIONS,
        s2LntPlan: "The 2024 LNT plan.",
        s3ParticipationPlan: "The 2024 participation plan.",
        ...overrides,
      },
      editionYear,
      editionName: `AfrikaBurn ${editionYear}`,
    };
  }

  it("seeds from the older edition the camp picked, not the latest", async () => {
    dbMock.queue([chosen()], [], [{ id: REGISTRATION }]);

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
      sourceRegistrationId: OLDER_REGISTRATION,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.source.editionYear).toBe(2024);
    const written = dbMock
      .queriesOfKind("insert")
      .at(-1)
      ?.arg("values") as Record<string, unknown>;
    expect(written.s2LntPlan).toBe("The 2024 LNT plan.");
    expect(written.carriedForwardFromId).toBe(OLDER_REGISTRATION);
  });

  it("marks NO section complete, even from an approved, fully complete source", async () => {
    // THE ROLLOVER RULE, on the new path. The source was approved with every
    // Form 1 section complete; none of that completeness may travel.
    dbMock.queue(
      [chosen()],
      [registration({ s2LntPlan: null, s3ParticipationPlan: null })],
      [{ id: REGISTRATION }],
    );

    await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
      sourceRegistrationId: OLDER_REGISTRATION,
    });

    const written = dbMock.queriesOfKind("update").at(-1)?.arg("set") as Record<
      string,
      unknown
    >;
    expect(written.completedSections).toEqual([]);
    expect(written).not.toHaveProperty("status");
  });

  it("refuses another camp's registration id, and writes nothing", async () => {
    dbMock.queue([chosen({ groupId: OTHER_CAMP })]);

    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
      sourceRegistrationId: OLDER_REGISTRATION,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/earlier registration/);
    expect(dbMock.queriesOfKind("insert")).toHaveLength(0);
    expect(dbMock.queriesOfKind("update")).toHaveLength(0);
  });

  it("refuses this edition's own row and a later one", async () => {
    for (const year of [2027, 2028]) {
      dbMock.reset();
      dbMock.queue([chosen({}, year)]);
      const result = await carryForwardRegistration({
        group: { id: GROUP, name: "Mad Hatters" },
        editionId: EDITION,
        editionYear: 2027,
        sourceRegistrationId: OLDER_REGISTRATION,
      });
      expect(result.ok, `year ${year}`).toBe(false);
      expect(dbMock.queriesOfKind("insert")).toHaveLength(0);
      expect(dbMock.queriesOfKind("update")).toHaveLength(0);
    }
  });

  it("refuses an id that matches nothing", async () => {
    dbMock.queue([]);
    const result = await carryForwardRegistration({
      group: { id: GROUP, name: "Mad Hatters" },
      editionId: EDITION,
      editionYear: 2027,
      sourceRegistrationId: OLDER_REGISTRATION,
    });
    expect(result.ok).toBe(false);
  });
});

describe("past registrations + the camp-side comparison", () => {
  /** A joined prior row as `listPriorRegistrations` selects it. */
  function priorRow(year: number, overrides: Record<string, unknown> = {}) {
    return {
      row: {
        id: `reg-${year}`,
        groupId: GROUP,
        editionId: `edition-${year}`,
        status: "approved",
        submittedAt: new Date(`${year}-01-10`),
        carriedForwardFromId: null,
        s2LntPlan: `LNT ${year}`,
        ...overrides,
      },
      editionYear: year,
      editionName: `AfrikaBurn ${year}`,
    };
  }

  it("lists only submitted earlier editions, newest first", async () => {
    dbMock.queue([
      priorRow(2026, { submittedAt: null, status: "draft" }),
      priorRow(2025, { status: "withdrawn" }),
      priorRow(2024),
    ]);
    const past = await listPastRegistrations(GROUP, 2027);
    expect(past.map((p) => p.editionYear)).toEqual([2025, 2024]);
  });

  it("finds a past registration by year, and nothing for an unsubmitted one", async () => {
    dbMock.queue([priorRow(2026, { submittedAt: null })]);
    expect(await getPastRegistration(GROUP, 2027, 2026)).toBeNull();

    dbMock.queue([priorRow(2025)]);
    const found = await getPastRegistration(GROUP, 2027, 2025);
    expect(found?.registrationId).toBe("reg-2025");
  });

  it("compares a draft that was NOT carried forward against the previous submitted edition", async () => {
    dbMock.queue([priorRow(2026)]);
    const comparison = await getRegistrationComparison({
      groupId: GROUP,
      editionYear: 2027,
      current: registration({
        carriedForwardFromId: null,
        s2LntPlan: "LNT 2027",
      }) as never,
    });
    expect(comparison?.basis).toBe("previous_edition");
    expect(comparison?.priorYear).toBe(2026);
    expect(comparison?.changes.map((c) => c.field)).toEqual(["s2LntPlan"]);
  });

  it("does not compare against a submitted row later sent back and edited", async () => {
    // submitted_at is never cleared and the wizard autosaves in
    // changes_requested / draft, so 2026's text is not what AfrikaBurn read.
    for (const status of ["changes_requested", "draft"] as const) {
      dbMock.queue([
        priorRow(2026, { status, s2LntPlan: "unsent edit" }),
        priorRow(2025),
      ]);
      const comparison = await getRegistrationComparison({
        groupId: GROUP,
        editionYear: 2027,
        current: registration({
          carriedForwardFromId: null,
          s2LntPlan: "LNT 2027",
        }) as never,
      });
      expect(comparison?.priorYear).toBe(2025);
      expect(comparison?.changes[0]?.prior).toBe("LNT 2025");
    }
  });

  it("is null for a first-time camp", async () => {
    dbMock.queue([]);
    expect(
      await getRegistrationComparison({
        groupId: GROUP,
        editionYear: 2027,
        current: null,
      }),
    ).toBeNull();
  });

  it("issues no write — reading history never touches completed_sections", async () => {
    dbMock.queue([priorRow(2026)], [priorRow(2026)], [priorRow(2026)]);
    await listPastRegistrations(GROUP, 2027);
    await getPastRegistration(GROUP, 2027, 2026);
    await getRegistrationComparison({
      groupId: GROUP,
      editionYear: 2027,
      current: null,
    });
    expect(
      dbMock.queries.filter((q) => q.kind !== "select").map((q) => q.kind),
    ).toEqual([]);
  });
});
