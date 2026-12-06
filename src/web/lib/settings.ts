/**
 * What each part of Settings says first: one headline, what it means, and
 * whether anything there needs doing. Most of Settings is to look at, so
 * most of these end by saying that nothing is needed. Plain functions, so
 * tests hold what they say.
 */
import type { SignInState } from "../../shared/api.js";
import type { PersonLevel } from "../../shared/team.js";

export interface SettingsSay {
  head: string;
  means: string;
}

const NOTHING = "Nothing here needs doing.";

/** This Genba, on one machine: where it runs and whether it is signed in to Sensei. */
export function thisGenbaSay(state: SignInState): SettingsSay {
  if (state === "demo") return { head: "This is a demo on this machine, with made-up data.", means: `It reaches no real Sensei and spends nothing. ${NOTHING}` };
  if (state === "ok") return { head: "Genba runs on this machine and is signed in to Sensei.", means: `Below is where it keeps its files and which key it uses. ${NOTHING}` };
  if (state === "unreachable") return { head: "Genba runs on this machine, and Sensei cannot be reached.", means: "The pages show what was read last. Genba tries again by itself, so there is nothing to do but wait or check the network." };
  if (state === "refused") return { head: "Genba runs on this machine, and Sensei refused its key.", means: "Nothing runs until Sensei takes a key. Paste a new one under Sign-in to Sensei and press Save the key." };
  return { head: "Genba runs on this machine and is not signed in to Sensei.", means: "Nothing runs until it is. Paste a key under Sign-in to Sensei and press Save the key." };
}

const MAY: Record<PersonLevel, string> = {
  see: "You can see every page and change nothing.",
  answer: "You can answer what waits and give a line an issue.",
  change: "You can change lines and limits, and set a developer to see only.",
};

/** The team and the server: that it is one, and what the person who looks may do there. */
export function teamSay(level: PersonLevel | null): SettingsSay {
  return {
    head: "This Genba is a server. Everyone signs in with Sensei.",
    means: `${level ? `${MAY[level]} ` : ""}What a person may do follows their role on Sensei. ${NOTHING}`,
  };
}

/** The limits of every line. They are changed on a line's own page. */
export function limitsSay(lines: number, mayChange: boolean): SettingsSay {
  if (lines === 0) return { head: "There is no line yet, so there are no limits yet.", means: "A limit says how many issues a line works on at once and how much it may spend. Each line gets its own when it is made." };
  return {
    head: lines === 1 ? "The two rules Genba goes by, and the limits of the line." : `The two rules Genba goes by, and the limits of ${lines} lines.`,
    means: `A limit says how many issues a line works on at once and how much it may spend. ${NOTHING} ${mayChange ? "To change a limit, open the line." : "An admin changes a limit on the line's page."}`,
  };
}

/** Each line's file, and whether Sensei has the line as the file says it. */
export function filesSay(lines: number, problems: number, changed: number, notSent = 0): SettingsSay {
  if (lines === 0) return { head: "There is no line yet, so there is no file yet.", means: "A line is one file: its steps, what each is told, what starts it and its limits." };
  const all = lines === 1 ? "The line is one file." : `Each of the ${lines} lines is one file.`;
  if (problems > 0) return { head: problems === 1 ? "1 line has a problem in its file." : `${problems} lines have a problem in their files.`, means: `${all} A line with a problem cannot be turned on. Open its file to see where the problem is.` };
  if (changed > 0) {
    return {
      head: changed === 1 ? "1 line is not on Sensei as its file says." : `${changed} lines are not on Sensei as their files say.`,
      means: `${all} A file that changed does nothing until the line is turned on again. Open its file to see what would change.`,
    };
  }
  // A line that was never tried or turned on is not on Sensei at all. That is no fault, so it is said and nothing is asked for.
  if (notSent >= lines) return { head: lines === 1 ? "The line is not on Sensei yet." : "No line is on Sensei yet.", means: `${all} It is sent to Sensei when the line is tried or turned on. ${NOTHING}` };
  if (notSent > 0) return { head: `${lines - notSent} of ${lines} lines are on Sensei as their files say.`, means: `${all} The rest were not tried or turned on yet. ${NOTHING}` };
  return { head: lines === 1 ? "The line is on Sensei as its file says." : "Every line is on Sensei as its file says.", means: `${all} ${NOTHING}` };
}
