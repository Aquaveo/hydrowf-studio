// A step's log as the page shows it. Pure: main.js draws it.

/** A log as a terminal shows it: a line redrawn with "\r" (a progress bar) shows its last drawing; a CRLF line
 *  ending is a plain one. */
export const asShown = (log) => String(log ?? "").split("\n")
  .map((line) => line.replace(/\r+$/, "").split("\r").pop()).join("\n");
