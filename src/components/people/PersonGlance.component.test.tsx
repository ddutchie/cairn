// @vitest-environment jsdom
/** The person page's "At a glance" strip: facts from the other People tabs about one person. */
import { describe, it, expect } from "vitest";
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { useCairnStore } from "@/store";
import type { PersonSummary } from "../../../shared/types/people-view";
import { PersonGlance } from "./PersonGlance";

const person = (id: string, name: string, extra: Partial<PersonSummary> = {}): PersonSummary => ({
  id, workspaceId: "ws1", name, aliases: [], emails: [], relationship: [], status: "confirmed", provenance: "explicit",
  isMe: false, agentPrivate: false, teams: [], createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
  ...extra,
});

describe("PersonGlance", () => {
  it("shows their time, rhythm, what they are to you, teams and place", () => {
    useCairnStore.setState({
      people: [
        person("me", "Me", { isMe: true, timezone: "Europe/London" }),
        person("p1", "Ada", {
          timezone: "America/New_York", cadence: "weekly", location: "New York",
          relationship: [{ type: "direct_report", provenance: "explicit" }],
        }),
      ],
    });
    render(<PersonGlance personId="p1" teams={[{ teamId: "t1", name: "Platform" }]} />);
    const strip = screen.getByRole("region", { name: "At a glance" });
    expect(within(strip).getByText("Their time")).toBeInTheDocument();
    expect(within(strip).getByText("No meeting yet")).toBeInTheDocument();
    expect(within(strip).getByText("Platform")).toBeInTheDocument();
    expect(within(strip).getByText("New York")).toBeInTheDocument();
    expect(within(strip).getByText("To you")).toBeInTheDocument();
  });

  it("is left out when there is nothing to say", () => {
    useCairnStore.setState({ people: [person("p2", "Bo")] });
    const { container } = render(<PersonGlance personId="p2" teams={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
