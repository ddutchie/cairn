import { describe, expect, it } from "vitest";
import {
  endsWithSecretLabel,
  findSecrets,
  redactSecrets,
  secretLabelStart,
  spokenWithoutSecrets,
} from "./secrets";

// Fixtures are built at run time so the file itself holds nothing a secret scanner would flag.
const OPENAI = "sk-proj-" + "abc123DEF456ghi789JKL012mno";
const ANTHROPIC = "sk-ant-api03-" + "AbCdEf1234567890xyzXYZ_-abc";
const GITHUB = "ghp_" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const AWS_ID = "AKIA" + "IOSFODNN7EXAMPLE";
const GOOGLE = "AIza" + "SyD-1234567890abcdefghijklmnopqrstu";
const STRIPE = "sk_live_" + "51HxQ2eLkdIwHu7ixP0aBcDeF";
const SLACK = "xoxb-" + "123456789012-1234567890123-AbCdEfGhIjKlMnOpQrStUvWx";
const JWT = "eyJhbGciOiJIUzI1NiJ9." + "eyJzdWIiOiIxMjM0NTY3ODkwIn0." + "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
const RANDOM = "kQ9xZ2mB7vN4pL8rT3wY6sD1fG5hJ0aE";
const PEM = "-----BEGIN RSA " + "PRIVATE KEY-----\nMIIEowIBAAKCAQEAuX\nabc\n-----END RSA " + "PRIVATE KEY-----";

const spoken = spokenWithoutSecrets;

describe("findSecrets: shapes", () => {
  it.each([
    ["OpenAI", OPENAI],
    ["Anthropic", ANTHROPIC],
    ["GitHub", GITHUB],
    ["AWS access key id", AWS_ID],
    ["Google", GOOGLE],
    ["Stripe secret", STRIPE],
    ["Slack bot", SLACK],
    ["JWT", JWT],
    ["Hugging Face", "hf_" + "AbCdEfGhIjKlMnOpQrStUvWxYz012345"],
    ["GitLab", "glpat-" + "AbCdEf123456GhIjKl78"],
  ])("finds a %s key in a sentence", (_name, secret) => {
    const text = `Use ${secret} for this.`;
    const [match] = findSecrets(text);
    expect(text.slice(match.start, match.end)).toBe(secret);
    expect(redactSecrets(text)).toBe("Use [redacted] for this.");
  });

  it("finds a whole private key block", () => {
    expect(redactSecrets(`key:\n${PEM}\nafter`)).toBe("key:\n[redacted]\nafter");
  });

  it("keeps the host of an address with a password", () => {
    expect(redactSecrets("Connect to postgres://admin:s3cret@db.example.com:5432/app now."))
      .toBe("Connect to postgres://admin:[redacted]@db.example.com:5432/app now.");
  });

  it("hides a secret query parameter but keeps the rest of the link", () => {
    expect(redactSecrets("Open https://api.example.com/x?access_token=abcdef123456&page=2"))
      .toBe("Open https://api.example.com/x?access_token=[redacted]&page=2");
  });

  it("finds card numbers that pass the Luhn check", () => {
    expect(redactSecrets("Card 4242 4242 4242 4242 expires soon.")).toBe("Card [redacted] expires soon.");
    expect(redactSecrets("Card 4242 4242 4242 4241 expires soon.")).toBe("Card 4242 4242 4242 4241 expires soon.");
    expect(redactSecrets("Card 4242 4242 4242 4242.", { cards: false })).toBe("Card 4242 4242 4242 4242.");
  });

  it("finds a long random string with no known prefix", () => {
    expect(redactSecrets(`random ${RANDOM} here`)).toBe("random [redacted] here");
    expect(redactSecrets(`random ${RANDOM} here`, { entropy: false })).toBe(`random ${RANDOM} here`);
  });
});

describe("findSecrets: labels", () => {
  it.each([
    ["The password is hunter2.", "The password is [redacted]."],
    ["The password for the office Wi-Fi is Tr0ub4dor&3, keep it safe.", "The password for the office Wi-Fi is [redacted], keep it safe."],
    ["Password: `swordfish`", "Password: `[redacted]`"],
    ['The passphrase is "correct horse battery staple".', 'The passphrase is "[redacted]".'],
    ["Your verification code is 482913.", "Your verification code is [redacted]."],
    ["Your login code is 482 913.", "Your login code is [redacted]."],
    ["Your PIN is 4821.", "Your PIN is [redacted]."],
    ["The client secret is xK9mQ2pL.", "The client secret is [redacted]."],
  ])("hides the value in %j", (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });

  it("can be turned off", () => {
    expect(redactSecrets("The password is hunter2.", { labels: false })).toBe("The password is hunter2.");
  });
});

describe("findSecrets: leaves ordinary text alone", () => {
  it.each([
    "The password is incorrect.",
    "The password is at least 12 characters long.",
    "The password manager is 1Password.",
    "The API key is stored in your Keychain.",
    "Set API key: OPENAI_API_KEY in your env.",
    "Tokens: 4,821 used today.",
    "Tokens: 12.5k so far.",
    "The token count is 4821.",
    "Pin it: now.",
    "The code is ready for review.",
    "The internationalization module is great.",
    "Open https://example.com/docs/getting-started?ref=home for more.",
    "See https://example.com/search?q=hello&key=a for more.",
    "The function getUserAccountSettingsForWorkspace2 is long.",
    "VoiceSettings2ComponentTest3AbcDefGhi",
    "Commit 3f9a1c2b4d5e6f708192a3b4c5d6e7f8091a2b3c landed.",
    "Timestamp 1733942400000 is fine.",
    "Call me at 415-555-0100.",
    "Open /Users/gerard/Library/Application Support/Cairn/workspaces/main.",
    "Budget (d0nVS0tQRGex) is due Friday.",
    "Open https://docs.google.com/document/d/1AbCdEfGh2IjKlMn3OpQrSt4UvWxYz5AbCdEf6Gh/edit to see it.",
    "See https://example.com/a/kQ9xZ2mB7vN4pL8rT3wY6sD1fG5hJ0aE now.",
    "![chart](https://cdn.example.com/img/Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56.png)",
    "Use sk-learn for this.",
    "The task-sk-board is fine.",
    "",
  ])("%j", (text) => {
    expect(findSecrets(text)).toEqual([]);
  });
});

describe("spokenWithoutSecrets", () => {
  it("says what a secret is instead of reading it", () => {
    expect(spoken(`Your new key is ${OPENAI}.`)).toBe("Your new key is a secret key.");
    expect(spoken(`Use ${GITHUB} to push.`)).toBe("Use a secret token to push.");
    expect(spoken("Connect to postgres://admin:s3cret@db.example.com:5432/app now.")).toBe("Connect to a connection string now.");
    expect(spoken("Card 4242 4242 4242 4242 expires soon.")).toBe("Card a card number expires soon.");
    expect(spoken(`Here it is:\n${PEM}`)).toBe("Here it is:\na private key");
  });

  it("says a labelled value is in the thread, so the sentence still reads", () => {
    expect(spoken("The password is hunter2.")).toBe("The password is in the thread.");
    expect(spoken("Your verification code is 482913.")).toBe("Your verification code is in the thread.");
    expect(spoken(`Here is the API key: ${ANTHROPIC}`)).toBe("Here is the API key: a secret key");
  });

  it("is safe to run twice", () => {
    const once = spoken(`The password is hunter2. Key: ${OPENAI}.`);
    expect(spoken(once)).toBe(once);
  });
});

describe("label helpers for sentence splitting", () => {
  it("knows when a clause ends with a secret's label", () => {
    expect(endsWithSecretLabel("The Wi-Fi password for the office")).toBe(true);
    expect(endsWithSecretLabel("Here is your API key")).toBe(true);
    expect(endsWithSecretLabel("Here is what I found in your notes")).toBe(false);
  });

  it("finds where the label starts when the value is about to follow", () => {
    const head = "Okay, your password is ";
    expect(secretLabelStart(head)).toBe(head.indexOf("password"));
    expect(secretLabelStart("Okay, your password manager ")).toBe(-1);
  });
});
