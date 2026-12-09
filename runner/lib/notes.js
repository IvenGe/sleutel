'use strict';
// What the runner remembers about sandboxes while it runs. Docker knows which sandboxes there are; these notes
// hold what Docker does not know: when one was last used, how long it may stay unused, which start of its
// container was prepared, and how its workspace on disk stands.
// Nothing here survives a restart of the runner, so every part copes with a note that is missing.
// This part only holds the notes. The parts that are handed one of them read and write it; boxes.js drops the
// notes of a sandbox that is gone.

// Returns { lastUse, idleMin, started, usage, disks, making, replaced }, all empty.
module.exports = function createNotes() {
  return {
    lastUse: new Map(),                       // sandbox name -> time
    idleMin: new Map(),                       // sandbox name -> minutes without use after which it is removed
    started: new Map(),                       // sandbox name -> { at: container start it was prepared for, booted, gen, up }
    usage: new Map(),                         // sandbox name -> MB in its workspace on disk, as last measured
    disks: new Map(),                         // sandbox name -> the watch on its workspace on disk
    making: new Set(),                        // sandbox names being created right now
    replaced: new Map(),                      // sandbox name -> why it was removed or made again, { reason, jobs, at, idleMin },
                                              // until an answer to its chat says so (run.js), it is old (cleanup.js), or
                                              // the user removes that sandbox herself (boxes.js)
  };
};
