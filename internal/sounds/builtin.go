package sounds

import (
	"math"
	"sync"
)

// The built-in sounds are synthesised here, so nothing ships with the app: a few instruments
// (an FM bell, a marimba's bars, an electric piano, a plucked string, water drops, glass), a
// small room around them, and the same loudness for all.

const rate = 44100

// voice renders one note at this pitch, until it has died away
type voice func(freq float64) []float64

type note struct {
	at, freq, gain float64
	v              voice
}

type builtin struct {
	id, name string
	notes    []note
	// how much of the room is heard
	wet  float64
	once sync.Once
	data []byte
	ms   int
}

func (b *builtin) build() {
	b.once.Do(func() {
		s := render(b.notes, b.wet)
		b.data = encodeWAV(s, rate)
		b.ms = len(s) * 1000 / rate
	})
}

func (b *builtin) wav() []byte {
	b.build()
	return b.data
}

// Note names, for reading the tunes below.
const (
	c5  = 523.25
	d5  = 587.33
	e5  = 659.25
	fs5 = 739.99
	g5  = 783.99
	a5  = 880.0
	b5  = 987.77
	d6  = 1174.66
	e6  = 1318.51
)

var marimbaBars = []mode{{1, 1, 1}, {3.93, 0.35, 0.35}, {9.2, 0.1, 0.15}}

var builtins = []*builtin{
	{id: "chime", name: "Chime", wet: 0.25, notes: []note{
		{at: 0, freq: g5, gain: 0.8, v: fmBell(3.5, 1.6, 0.32)},
		{at: 0.12, freq: d6, gain: 0.75, v: fmBell(3.5, 1.6, 0.36)},
	}},
	{id: "pop", name: "Pop", wet: 0.12, notes: []note{
		{at: 0, freq: 520, gain: 1, v: drop(2.2, 0.035)},
	}},
	{id: "ding", name: "Ding", wet: 0.3, notes: []note{
		{at: 0, freq: a5, gain: 1, v: fmBell(2, 1.2, 0.45)},
	}},
	{id: "bubble", name: "Bubble", wet: 0.15, notes: []note{
		{at: 0, freq: 380, gain: 0.9, v: drop(1.9, 0.03)},
		{at: 0.085, freq: 560, gain: 0.8, v: drop(2, 0.03)},
		{at: 0.16, freq: 760, gain: 0.55, v: drop(2, 0.028)},
	}},
	{id: "marimba", name: "Marimba", wet: 0.2, notes: []note{
		{at: 0, freq: c5, gain: 0.8, v: bars(0.28, marimbaBars, 0.3)},
		{at: 0.1, freq: e5, gain: 0.8, v: bars(0.28, marimbaBars, 0.3)},
		{at: 0.2, freq: g5, gain: 0.9, v: bars(0.34, marimbaBars, 0.3)},
	}},
	{id: "soft", name: "Soft", wet: 0.3, notes: []note{
		{at: 0, freq: d5, gain: 0.6, v: epiano(0.5)},
		{at: 0.05, freq: fs5, gain: 0.55, v: epiano(0.5)},
		{at: 0.1, freq: a5, gain: 0.55, v: epiano(0.55)},
	}},
	{id: "pluck", name: "Pluck", wet: 0.2, notes: []note{
		{at: 0, freq: e5, gain: 0.8, v: pluck(0.35)},
		{at: 0.11, freq: b5, gain: 0.75, v: pluck(0.4)},
	}},
	{id: "glass", name: "Glass", wet: 0.35, notes: []note{
		{at: 0, freq: a5, gain: 0.7, v: glass(0.45)},
		{at: 0.06, freq: e6, gain: 0.5, v: glass(0.45)},
	}},
}

// Builtins lists the sounds that come with WhatsZori.
func Builtins() []Info {
	out := make([]Info, 0, len(builtins))
	for _, b := range builtins {
		b.build()
		out = append(out, Info{ID: b.id, Name: b.name, Builtin: true, Duration: b.ms})
	}
	return out
}

func builtinByID(id string) (*builtin, bool) {
	for _, b := range builtins {
		if b.id == id {
			return b, true
		}
	}
	return nil, false
}

func seconds(s float64) int { return int(s * rate) }

// env is a smooth attack, then an exponential fade with time constant tau.
func env(t, attack, tau float64) float64 {
	a := 1.0
	if t < attack {
		x := t / attack
		a = x * x * (3 - 2*x)
	}
	return a * math.Exp(-t/tau)
}

// span is how long a note with this envelope lasts until it's 60 dB down.
func span(attack, tau float64) int { return seconds(attack + tau*6.9) }

// fmBell: a sine whose phase is pushed by another at ratio×freq; the push (the brightness) fades
// faster than the tone, the way a struck bell mellows.
func fmBell(ratio, index, tau float64) voice {
	return func(f float64) []float64 {
		out := make([]float64, span(0.002, tau))
		for i := range out {
			t := float64(i) / rate
			mod := index * math.Exp(-t/(tau*0.35)) * math.Sin(2*math.Pi*f*ratio*t)
			v := math.Sin(2*math.Pi*f*t + mod)
			// a second, slightly sharp carrier makes it shimmer
			v += 0.25 * math.Sin(2*math.Pi*f*1.0012*t+mod*0.6)
			out[i] = env(t, 0.002, tau) * v / 1.25
		}
		return out
	}
}

// mode is one of a bar's vibrations: its pitch over the note, level, and fade relative to it.
type mode struct{ ratio, level, tau float64 }

// bars: a struck wooden bar (its modes) with a soft mallet's knock.
func bars(tau float64, modes []mode, knock float64) voice {
	return func(f float64) []float64 {
		out := make([]float64, span(0.001, tau))
		rnd := uint32(1)
		var lp float64
		for i := range out {
			t := float64(i) / rate
			var v float64
			for _, m := range modes {
				if f*m.ratio > 18000 {
					continue
				}
				v += m.level * math.Exp(-t/(tau*m.tau)) * math.Sin(2*math.Pi*f*m.ratio*t)
			}
			v *= min(1, t/0.001)
			if t < 0.02 {
				rnd = rnd*1664525 + 1013904223
				lp += 0.25 * (float64(int32(rnd))/math.MaxInt32 - lp)
				v += knock * lp * math.Exp(-t/0.003)
			}
			out[i] = v
		}
		return out
	}
}

// epiano: a mellow electric piano (FM at 1:1) with the tine's short bright tick.
func epiano(tau float64) voice {
	return func(f float64) []float64 {
		out := make([]float64, span(0.006, tau))
		for i := range out {
			t := float64(i) / rate
			mod := 1.1 * math.Exp(-t/(tau*0.5)) * math.Sin(2*math.Pi*f*t)
			v := math.Sin(2*math.Pi*f*t + mod)
			v += 0.3 * math.Sin(2*math.Pi*f*1.003*t+mod*0.8)
			if f*7 < 18000 {
				v += 0.12 * math.Exp(-t/0.03) * math.Sin(2*math.Pi*f*7*t)
			}
			out[i] = env(t, 0.006, tau) * v / 1.4
		}
		return out
	}
}

// pluck: a plucked string (Karplus–Strong), fading with time constant tau.
func pluck(tau float64) voice {
	return func(f float64) []float64 {
		n := int(rate/f + 0.5)
		buf := make([]float64, n)
		rnd := uint32(7)
		var prev float64
		for i := range buf {
			rnd = rnd*1664525 + 1013904223
			// a softer pick: the noise a little smoothed
			prev += 0.5 * (float64(int32(rnd))/math.MaxInt32 - prev)
			buf[i] = prev
		}
		// each sample comes round once a period: this much loss per round gives tau
		loss := math.Exp(-1 / (tau * f))
		out := make([]float64, span(0, tau))
		for i := range out {
			j, k := i%n, (i+1)%n
			out[i] = buf[j] * min(1, float64(i)/(0.001*rate))
			buf[j] = loss * 0.5 * (buf[j] + buf[k])
		}
		return out
	}
}

// drop: a water drop, a short tone whose pitch shoots up as the bubble closes.
func drop(rise, tau float64) voice {
	return func(f float64) []float64 {
		out := make([]float64, span(0.001, tau))
		var ph float64
		for i := range out {
			t := float64(i) / rate
			k := 1 - math.Exp(-t/(tau*0.6))
			ph += 2 * math.Pi * f * (1 + (rise-1)*k) / rate
			out[i] = env(t, 0.001, tau) * math.Sin(ph)
		}
		return out
	}
}

// glass: a rubbed glass, slow to start, with a slow beat and faint inharmonic overtones.
func glass(tau float64) voice {
	return func(f float64) []float64 {
		out := make([]float64, span(0.015, tau))
		for i := range out {
			t := float64(i) / rate
			v := math.Sin(2*math.Pi*f*t) + 0.6*math.Sin(2*math.Pi*(f+1.6)*t)
			v += 0.22 * math.Exp(-t/(tau*0.4)) * math.Sin(2*math.Pi*f*2.32*t)
			v += 0.08 * math.Exp(-t/(tau*0.25)) * math.Sin(2*math.Pi*f*4.25*t)
			out[i] = env(t, 0.015, tau) * v / 1.7
		}
		return out
	}
}

// reverb is a small room: four damped combs side by side, then two all-passes (Schroeder).
func reverb(in []float64, wet float64) []float64 {
	if wet == 0 {
		return in
	}
	room := make([]float64, len(in))
	for _, d := range []float64{0.0297, 0.0371, 0.0411, 0.0437} {
		n := seconds(d)
		buf := make([]float64, n)
		var lp float64
		for i, x := range in {
			j := i % n
			y := buf[j]
			// the walls soak up the highs first
			lp = 0.7*y + 0.3*lp
			buf[j] = x + 0.78*lp
			room[i] += y / 4
		}
	}
	for _, d := range []float64{0.005, 0.0017} {
		n := seconds(d)
		buf := make([]float64, n)
		for i, x := range room {
			j := i % n
			y := buf[j] - 0.5*x
			buf[j] = x + 0.5*y
			room[i] = y
		}
	}
	for i := range in {
		room[i] = in[i] + wet*room[i]
	}
	return room
}

// render mixes the notes in the room, trims the silence and brings every sound to about the
// same loudness.
func render(notes []note, wet float64) []float64 {
	parts := make([][]float64, len(notes))
	var end int
	for i, n := range notes {
		parts[i] = n.v(n.freq)
		end = max(end, seconds(n.at)+len(parts[i]))
	}
	if wet > 0 {
		end += seconds(0.8)
	}
	out := make([]float64, end)
	for i, n := range notes {
		s := seconds(n.at)
		for j, x := range parts[i] {
			out[s+j] += n.gain * x
		}
	}
	out = reverb(out, wet)

	// no rumble or offset (below 40 Hz), and the very top a little softened
	r := 1 - 2*math.Pi*40/rate
	var hp, x1, lp, peak float64
	for i, x := range out {
		hp = r * (hp + x - x1)
		x1 = x
		lp += 0.7 * (hp - lp)
		out[i] = lp
		peak = max(peak, math.Abs(lp))
	}
	if peak == 0 {
		return out
	}

	// cut where it's 60 dB down, or at 1.6 s with the room fading out over the last 0.3 s; a
	// short fade either way so it never clicks
	last := len(out) - 1
	for last > 0 && math.Abs(out[last]) < peak*0.001 {
		last--
	}
	fade := seconds(0.04)
	if last+1 > seconds(1.6) {
		last, fade = seconds(1.6)-1, seconds(0.3)
	}
	out = out[:last+1]
	fade = min(len(out), fade)
	for i := 0; i < fade; i++ {
		x := float64(i) / float64(fade)
		out[len(out)-1-i] *= x * x
	}

	// as loud as each other: the first 0.4 s at the same RMS, the peak kept below -2 dBFS
	var sum float64
	n := min(len(out), seconds(0.4))
	for _, x := range out[:n] {
		sum += x * x
	}
	rms := math.Sqrt(sum / float64(n))
	k := min(0.8/peak, 0.16/rms)
	for i := range out {
		out[i] *= k
	}
	return out
}
