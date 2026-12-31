/** The few things a new owner needs to know, shown once on a new mountain and from the menu after that. */
export function showHelp(o: { mountain: string; first: boolean; touch: boolean; onGoals(): void; onClose?(): void; council?: boolean; onCouncil?(on: boolean): void }): void {
  const el = document.createElement('div');
  el.className = 'modal help';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  const look = o.touch
    ? 'Drag with one finger to move over the mountain, with two to turn and tilt, pinch to come closer.'
    : 'Drag to move over the mountain (the arrow keys do it too), drag with the right button to turn and tilt, scroll to come closer.';
  const build = o.touch
    ? 'The tools along the bottom lay runs, lifts, huts and lodges, and shape the ground. Tap once to see what a thing would cost there, again to build it.'
    : 'The tools on the left lay runs, lifts, huts and lodges, and shape the ground. A run takes its colour from how steep the ground really is. <kbd>Z</kbd> undoes.';
  // what there is to know, each under its word
  const items: [string, string][] = [
    ['Look', `${look}`],
    ['Build', `${build}`],
    ['Read', `The figures along the top open the books: money (with a Statistics page of charts over the days and years), visitors and what they say, weather and snow, what is open and shut, the snowcats and huts. Each window begins with its figures and what needs you; the long explanations are folded under “How this works”. ${o.touch ? 'Tap' : 'Click'} anything on the mountain for its own numbers.`],
    ['Lifts', `Nine kinds, from a children’s conveyor and a T-bar to a 3S gondola; the panel says what each is for. A lift can have stations part-way where people get on and off, carries people down as well as up (all but the two that pull or carry people up the snow), can be rebuilt as another kind on its own line or given a new leg, and can run at half or a third on quiet days, or by the queue (as every chairlift and gondola does on a day when nothing is skied). A gondola with a mid-station runs in sections: each can be shut, and stops for wind, by itself. Anything with a price is chosen first and bought with a button.`],
    ['Houses', `The house tool sorts what it builds by what it is for: food on the mountain; beds in the village or up beside a run or a station (an igloo village too, which melts in a thaw and is built again when the snow is back); something to do after skiing; summer attractions; sights (a viewing platform, a footbridge hung over a gully, a summit chapel); works that change what things cost you (a ticket hall with lockers, a ski-school meeting place, a staff house, a supply depot, a snowmaking reservoir, a snow depot); and the resort's own service: a rescue station, a snowcat garage, a lift workshop, an avalanche post.`],
    ['Adding on', `A house can grow. Its card sells what fits it: a bigger sun terrace, a glazed porch, an umbrella bar or a dormitory wing for a hut; a spa wing, a garage or conference rooms for a hotel; a solar roof for almost anything. A hut serves at the table or from a counter. A run's card lays something out on it: a snow park, a children's fun slope, a race course with timing, an evening toboggan run.`],
    ['Village', `The village is the villagers' own. Day visitors come up the valley road by car and need somewhere to park: when the places are full the rest drive on. Every car park is a way in of its own: put a lift and a run beside it and the resort has a second beginning. It can stand wherever a road can be laid to it: the road in is drawn as you point, and its length and its ground are in the price, little across a meadow and a great deal up the mountain; a ski bus joins it to the village, and buses, trains and coaches can be arranged from elsewhere (Running the resort, Getting here). When trade is good, families build guesthouses, a snack bar or a sports shop of their own; what they take is theirs, their guests ski with your pass, and any of them can be bought. Families in the old houses take up trades as well (a bakery, a doctor, mountain guides, a cinema, a campsite), and which ones follows the resort you build; each helps in one way, listed under Running the resort. Click a house with a sign to read what it does.`],
    ['Views', `The mountain has its views built in: the Views map (${o.touch ? 'the map button' : '<kbd>6</kbd>'}) shows where the country opens out below, and where the sun can be watched going down. Whatever stands on such ground does better: lunch and rooms fetch more, people who do not ski ride up to eat there, guests stay for the sunset, walkers sleep under a hut's roof, and a piste across it is liked for it.`],
    ['Where people want to go', `The map “Where people are heading” (${o.touch ? 'the map button' : '<kbd>7</kbd>'}) draws a line from each station people got on at to the place they went: the run they skied next, the table they rode up hungry for, the village, a view, the way home; thicker for more of them. A lift's card lists where its riders go, adding to 100 %. The Visitors window lists the places most sought, and the ones that are wanted but hard to reach, with the queue it costs to get there and the lift it hangs on: that is where another way up pays most. People look for a way round a queue: they look at it again when they reach it, count those already walking to it, and take another lift to the same runs if one has room.`],
    ['Snow', `More falls the higher you go, and it melts from the valley up. The Snow map (${o.touch ? 'the map button' : '<kbd>4</kbd>'}) shows where it lies; snow cannons on the low stretch of a run keep it open in a thaw.`],
    ['Avalanches', `Steep open slopes high on the mountain load up with new snow and wind, and let go. The Avalanche map (${o.touch ? 'the map button' : '<kbd>5</kbd>'}) shows where they start, how far they run and how dangerous each is today. A run under a loaded slope is roped off; a slide buries runs and can break lift towers. An avalanche post shoots the slopes at dawn, and again through a snowfall, while they are still small.`],
    ['Music', `Composed as it plays: calm in the early morning and livelier as a fine day goes on, changing with the weather and the season. It marks goals, avalanches and the opening of the lifts. It has its own switch in the ··· menu, beside the one for sound.`],
    ['Night skiing', `Floodlights on a run, from its card, open it again from a quarter to six until nine. Evening skiers buy the evening ticket: half a day pass unless you set it otherwise.`],
    ['Windows', `${o.touch ? 'A faded edge means a window has more to scroll to.' : 'Drag a window by its title to move it out of the way; the small arrow beside its × puts it back. A faded edge means there is more to scroll to. <kbd>Esc</kbd> shuts or cancels one thing at a time.'}`],
    ['Time', `${o.touch ? 'The arrows by the clock set the pace.' : '<kbd>Space</kbd> pauses, <kbd>,</kbd> and <kbd>.</kbd> set the pace.'} Nights pass quickly. A year is forty days, from December round to December, and the top bar gives the date. Nobody declares a season: each run is a ski run while enough of it has the snow and a path when the snow has gone, skiers and walkers come side by side for whatever is open for them, and a lift stands by on a day when nothing open leads to it.`],
    ['Open and shut', `The switch in the top bar (its figure is how many runs are skied today) lists everything that opens and shuts, one line each: what it is today, and one switch. Every switch has the same words: By rule (an A: the snow, the wind and the season decide), or by your hand (a pin): Open, Path or Shut. Tick For today only and it goes back by itself at seven tomorrow. What needs you comes first, then what waits for snow and what you set by hand; the rest is folded into the parts of the resort, a lift with the runs and houses it serves, each part with one switch for all of it. Under Rules you say how much snow opens a run, how deep the cannons lay, on which evenings the lights go on, whether a lift runs on busy days only (in its own menu), and whether a hut nobody can reach is staffed. A plan keeps every switch as it stands under a name and puts them all back with one click. Each morning the window says what the rules changed at seven, with a button to undo each for the day. The map Open and shut (8) shows the same in colour on the mountain. The switch at the top of the window turns it to three more lists: the runs by their snow, the runs by their surface (with the grooming of each), and the lifts by wind and queue.`],
    ['The week', `The top bar names the day. More people think of coming at a weekend and in the holiday weeks (Christmas, February and Easter in winter, the school holidays in summer), fewer on a weekday. Money has a page “Tickets” for what follows from that: the two prices, what each kind of ticket sold, a surcharge on the busy days and a discount on the quiet ones, the afternoon, evening and beginners’ tickets, rates for those who sleep here, book ahead or come by train or coach, a season pass, a pass for the valley’s own people. With part of the mountain shut a day is worth less, and the pass follows it unless you say otherwise. Its page “Contracts” has what other people offer (a tour operator for your beds, a sponsor’s name on a lift, a race on a course you have laid out), what power costs this week and fixing its price, and what the insurer asks after the accidents of the last weeks. On race day the run is shut to the public; the racers start at ten and again at one, a crowd stands along the course, the loudspeakers come as news, and a flag in the top bar opens the board.`],
    ['The council', `Off unless you call it (the ··· menu). Then the valley has five seats: the farmers, the innkeepers, the old families, the young and the forester. Each thinks of the resort by what it does to the things they care about, and says why. They ask for things: do it, promise it by a day and be held to it, or refuse. What you want from the village (land they keep closed, a lower rent, their share of the ski bus, a festival, late hours for the bars) is put as a motion and voted on Monday morning; a gift to the parish, a promise or your weight as the valley’s biggest investor can go behind it. Lean too often and the whole valley votes instead.`],
    ['Paths', `The run tool also lays trails: paths that may climb, branch like runs, and lead to a view, a hut or the village. They are walked whenever they are clear of snow, and in snow too if you have a track rolled along them. A run’s card says what it is while it is not skied: a footpath, a bike trail (shaped once, for riders who pay a bike pass), both, or rested for the cows. The house tool’s Summer group has a beach for the lake, a rope course, a coaster, a zip line, a via ferrata and a paragliding launch.`],
    ['Saves', `The game keeps your resort by itself. “Save and load” in the ··· menu keeps more copies under names of your own and writes a resort to a file you can carry to another computer.`],
    ['Aim', `The flag at the top holds the goals. Each one reached brings a grant towards the next thing to build.`],
  ];
  /** what a new owner needs on the first morning; the rest is folded away below it */
  const FIRST = ['Look', 'Build', 'Read', 'Time', 'Aim'];
  const li = ([name, body]: [string, string]) => `<li><b>${name}</b><span>${body}</span></li>`;
  /** a few words under each subject's name, so the folded list can be read down like a table of contents */
  const ABOUT: Record<string, string> = {
    Lifts: 'nine kinds, mid-stations, pace, wind',
    Houses: 'food, beds, fun and what serves the resort',
    'Adding on': 'terraces, wings and what else a house can grow',
    Village: 'parking, ski buses and the villagers’ own trade',
    Views: 'where the country opens out, and what it is worth',
    'Where people want to go': 'the map of where each rider was heading',
    Snow: 'where it lies, cannons, ropes',
    Avalanches: 'danger, closures and the blasting team',
    Music: 'follows the hour, the weather and the day',
    'Night skiing': 'floodlights and the evening ticket',
    Windows: 'moving them and putting them back',
    'Open and shut': 'rules, switches, plans, lists',
    'The week': 'weekends, holiday weeks, events',
    'The council': 'five seats, off unless you call it',
    Paths: 'trails for walkers and bikes',
    Saves: 'named copies and files',
  };
  const topic = ([name, body]: [string, string]) => `<details class="topic"><summary><b>${name}</b><span>${ABOUT[name] ?? ''}</span></summary><p>${body}</p></details>`;
  const list = `<ul class="how">${items.filter(([n]) => FIRST.includes(n)).map(li).join('')}</ul><h3 class="more">${o.first ? 'Everything else, for when you want it' : 'Everything else, by subject'}</h3><div class="topics">${items.filter(([n]) => !FIRST.includes(n)).map(topic).join('')}</div>`;
  el.innerHTML = `<div>
    <button class="close" data-a="go" aria-label="Close">×</button>
    <div class="scroll">
    <h2>${o.first ? `Welcome to ${o.mountain}` : 'How to play'}</h2>
    <p>${o.first ? 'The mountain is yours: a village, two lifts and three runs to begin with, some money and a loan.' : `${o.mountain}: a village, a mountain, and what you make of them.`} Make it a place people come back to.</p>
    ${list}
    </div>
    <div class="foot">
    ${o.onCouncil ? `<label class="opt"><input type="checkbox" data-opt="council" ${o.council ? 'checked' : ''}/><span><b>Play with the village council.</b> Five seats that speak for the valley: they ask for things, vote on what you want from the village, and hold you to your word. With it come a rent for the farmers’ meadows and land that is closed until the council opens it. Harder and livelier; it can be called or dismissed at any time from the ··· menu.</span></label>` : ''}
    <footer><button class="primary" data-a="go">${o.first ? 'Open the lifts' : 'Back to the mountain'}</button><button data-a="goals">Show the goals</button></footer>
    </div>
  </div>`;
  const close = () => {
    const box = el.querySelector('[data-opt="council"]') as HTMLInputElement | null;
    if (box && o.onCouncil && box.checked !== !!o.council) o.onCouncil(box.checked);
    el.remove();
    removeEventListener('keydown', onKey, true);
    o.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  addEventListener('keydown', onKey, true);
  el.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).dataset.a;
    if (e.target === el || a === 'go') close();
    else if (a === 'goals') {
      close();
      o.onGoals();
    }
  });
  document.body.appendChild(el);
  // (the text is read from the top: the button takes the keys without pulling the page down to it)
  (el.querySelector('button.primary') as HTMLElement).focus({ preventScroll: true });
}
