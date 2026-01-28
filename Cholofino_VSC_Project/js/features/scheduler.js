/**
 * 🚀 PERFORMANCE SCHEDULER
 * Manages task execution based on browser idle state.
 * Uses 'requestIdleCallback' to prevent Main Thread blocking.
 */

const queue = [];
const isRunning = false;

// Feature detection or fallback
const rIC = window.requestIdleCallback || ((cb) => setTimeout(() => cb({
    didTimeout: false,
    timeRemaining: () => 1
}), 50));

/**
 * Schedules a task to run when the browser is idle.
 * @param {Function} task - The function to execute
 * @param {string} name - Label for debugging (optional)
 * @param {number} priority - Lower runs first (default 1)
 */
export function scheduleTask(task, name = "Task", priority = 1) {
    queue.push({ task, name, priority });
    queue.sort((a, b) => a.priority - b.priority); // High priority (low number) first

    if (!isRunning) {
        processQueue();
    }
}

function processQueue() {
    if (queue.length === 0) return;

    rIC((deadline) => {
        while ((deadline.timeRemaining() > 0 || deadline.didTimeout) && queue.length > 0) {
            const item = queue.shift();
            try {
                // console.debug(`⚡ [Scheduler] Running: ${item.name}`); // Commented for production silence
                item.task();
            } catch (e) {
                console.warn(`⚠️ [Scheduler] Error in ${item.name}:`, e);
            }
        }

        if (queue.length > 0) {
            processQueue(); // Continue next frame if content remains
        }
    }, { timeout: 2000 }); // Mandate run within 2s
}
