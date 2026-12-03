"""Small wall-clock measurements; no extra mesh loading or processing."""
from contextlib import contextmanager, nullcontext
import json
from time import perf_counter


class PreparationTimings:
    def __init__(self, clock=perf_counter):
        self.clock = clock
        self.started = clock()
        self.stages = []

    @contextmanager
    def measure(self, name):
        started = self.clock()
        completed = False
        try:
            yield
            completed = True
        finally:
            seconds = max(0.0, self.clock() - started)
            self.stages.append({"name": name, "seconds": seconds, "completed": completed})
            print(f"[TIME] {name}: {seconds:.3f} s" + ("" if completed else " (interrupted)"), flush=True)

    def write(self, output):
        report = {"version": 1, "elapsed_seconds": max(0.0, self.clock() - self.started), "stages": self.stages}
        try:
            output.mkdir(parents=True, exist_ok=True)
            temporary = output / "timings.json.part"
            temporary.write_text(json.dumps(report, indent=2), encoding="utf-8")
            temporary.replace(output / "timings.json")
        except OSError as error:
            print(f"[INFO] Could not save preparation timings: {error}", flush=True)
        return report


def measure(timings, name):
    return timings.measure(name) if timings is not None else nullcontext()
