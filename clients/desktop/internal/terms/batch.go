package terms

// An Answer to a question on the device: once, chat (and the chat grant is kept), no, or timeout (nobody answered,
// which counts as a No).
type Answer string

const (
	Once    Answer = "once"
	Chat    Answer = "chat"
	No      Answer = "no"
	Timeout Answer = "timeout"
)

// Allows says whether the answer lets the job run.
func (a Answer) Allows() bool { return a == Once || a == Chat }

// A BatchPlan: the steps the one question of a batch names, and what became of each step (done, denied, timeout,
// refused:<reason>, not-done).
type BatchPlan struct {
	Question []int    `json:"question"`
	Steps    []string `json:"steps"`
}

// Batch goes through a batch step by step (§2.3, vectors/batch.json): steps decide allows run; at the first step that
// asks, one question covers it and every later step that asks; a No or no answer ends the batch there; a refused step
// stops it.
func Batch(decisions []Decision, answer Answer) BatchPlan {
	out := BatchPlan{Question: []int{}, Steps: []string{}}
	stopped, asked := false, false
	for i, d := range decisions {
		switch {
		case stopped:
			out.Steps = append(out.Steps, "not-done")
		case d.Result == Refuse:
			out.Steps = append(out.Steps, "refused:"+d.Reason)
			stopped = true
		case d.Result == Allowed:
			out.Steps = append(out.Steps, "done")
		default:
			if !asked {
				asked = true
				for k := i; k < len(decisions); k++ {
					if decisions[k].Result == Asks {
						out.Question = append(out.Question, k)
					}
				}
			}
			if answer.Allows() {
				out.Steps = append(out.Steps, "done")
			} else {
				if answer == Timeout {
					out.Steps = append(out.Steps, "timeout")
				} else {
					out.Steps = append(out.Steps, "denied")
				}
				stopped = true
			}
		}
	}
	return out
}
