import { describe, expect, it } from "vitest";
import {
  cleanRequesterName,
  describeGatewayRequester,
  parseGatewayRequester,
} from "../gateway-requester";

describe("gateway requester", () => {
  it("shows a sender's name as one plain, short line", () => {
    const rightToLeft = String.fromCodePoint(0x202e);
    expect(cleanRequesterName(` Dana\n${rightToLeft}Reyes\t `)).toBe("Dana Reyes");
    expect([...cleanRequesterName("🦊".repeat(200))]).toHaveLength(60);
    expect(cleanRequesterName(42)).toBe("");
  });

  it("reads back only what the app stores", () => {
    expect(parseGatewayRequester({ name: "Dana", channel: "slack", admin: true })).toEqual({
      name: "Dana",
      channel: "slack",
    });
    expect(parseGatewayRequester({ name: "Dana", channel: "constructor" })).toBeUndefined();
    expect(parseGatewayRequester(null)).toBeUndefined();
  });

  it("says where they asked", () => {
    const from = (channel: "slack" | "email" | "twilio_sms" | "whatsapp_cloud") =>
      describeGatewayRequester({ name: "Dana", channel });
    expect(from("slack")).toBe("Dana on Slack");
    expect(from("email")).toBe("Dana by email");
    expect(from("twilio_sms")).toBe("Dana by text message");
    expect(from("whatsapp_cloud")).toBe("Dana on WhatsApp");
  });
});
