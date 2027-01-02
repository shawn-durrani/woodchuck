# Testing

The tests run with no API keys and never call Claude, OpenAI or GitHub.
CI runs all of them on every pull request, and a pull request can merge
only when they pass. Run them before you push. Each test has 30 seconds,
since a test that writes a design's history to git can take several on a
busy computer.

```bash
npm run typecheck
npm test
npm run build
```

The Python tests check the docs and the scripts. They need Python 3.12 or
newer with [pytest](https://docs.pytest.org) installed.

```bash
python -m pytest tests/ -q
```

## What the TypeScript tests hold

### The core

The core tests in `packages/core/test` pin the woodworking to numbers.
Each joint in the library is built on sample boards and checked for its cut
sizes, its machining and its warnings, and every worked example has to
build with no errors. The record console example in the app is the
acceptance test, with its drawer width pinned to the millimetre. Other
tests cover expressions, the checks, cutting layouts, finishes and their
colour arithmetic, what changed between versions, view commands and the
tabs they open, the workshop drawings and the sheet the 2D views are drawn
on.
[The acceptance test](#the-acceptance-test-the-record-console) has the
console's numbers.

Cuts have tests of their own. The flat geometry is held to exact numbers
on small invented shapes, such as a notch flush with an edge, a circle that
touches one and a slot that splits a part. An invented drawer whose sides
slope from a tall back to a low front checks a slope that follows its
neighbours, its words on the cut list and its area for the finish. The cut
operations are held to what they refuse and to a panel keeping its cuts
through any other change. Every example with no cuts has to derive and
check to a fixed digest, so cuts can't change a design that has none. The
digests for the checks cover each joint example with its joint taken out
too, so the overlap and contact checks get something to say.

The checks on cut parts run on an invented shelf unit and on the joint
library's worked examples. A board clear of a slope is held to no overlap,
and one that runs into it to the deepest overlap along each axis. A block
resting where a notch took the wood is held to floating. Each new problem
has a pass and a fail with its words pinned: wood left too thin, a joint
with no wood where its parts meet, a housing that runs out into a cutout,
and a cut into a mortise, a half lap or a slot. Screws are held to spreading
over the wood a cut leaves. `gap_x`, `gap_y` and `gap_z` are held to exact
numbers on a slope, on boxes and on parts at right angles. An invented
drawer checks a rule that reads the blank's top and fails, where the gap
to the slope passes.

The pictures of a cut part have tests of their own, on an invented tray
with sloped sides and a panel with a round hole, a slot and a notch. The
plan views are held to the side's true outline from each side, to holes
drawn open by the even-odd rule, and to walls hidden behind wood left out.
The workshop drawings are held to the slope's angle, the height at each
end, each hole's place and size, and a part turned over for its machining.
The record console's two sides have their grooves at the back. One is
turned over, and the tests hold both sheets to naming their views and to
giving the grooves the same place from their face edge, the front.

### Bevels

An invented 600 × 200 × 18 drawer front has a 12 × 12 bevel behind its top
edge. It's held to 6 mm left square and 45° in its solid, its areas, the
cut list and its sheet, with the blank unchanged. A bevel that isn't 45° is
tried on all four edges, off both faces, with the part lying each of three
ways. Each refusal has its words pinned, and so do the warnings where a
bevel takes wood from a joint or its screws. The copies in an array keep
the bevel, and a plain front keeps off its row. The mesh is held to a
closed solid with the volume the bevels leave, through a mitred corner, a
hole and a notch.

### Recesses

An invented 400 × 700 × 18 door has two 35 mm hinge cups, 13 mm deep, in
its back. It's held to a clean check, an unchanged blank and cutting layout,
a whole front, and the same words on the cut list and its sheet. A recess is
tried from both faces with the part lying each of three ways. Each refusal
and warning has its words pinned, with the sizes that only just pass beside
them. The hinge's box fits the cup, and one a millimetre too deep doesn't.
A mirror image, a plain door and a door cut from its front each keep a row
of their own. The mesh is held to the volume the recesses leave.

### Details and centres on a part's sheet

An invented record rack's rail, 1500 long and 45 wide with three pairs of
fins housed 4 mm apart, holds the details of spots too small to read. Its
sheet is held to the detail's chains and scale, to the three pairs sharing
one detail, and to the main view keeping where each pair starts. With the
notes left off, its detail is held to drawing full size with a caption of
what's cut. The record console's drawer side holds a narrow gap's number
written past the end of its row.

An invented hall frame holds Domino mortises set out by their centres. Its
rails are held to each centre on the chains and in the notes, and to the
middle they're set out from. Each of its Domino details is held to its
fence face and height, and its Domino settings sheet to every group's
tenon, depth, width setting, fence and centre lines. Its two rails are
held to giving the same brace mortise the same setup. The Domino tests
hold a joint's tight and loose mortises to sharing their centres.

The rule for a part's face side and face edge is held on invented boxes.
The drawings tool and the Print window's tick are held to putting the notes
on, the same each time they're asked. Every example's sheets, with the notes
and without, are held to no text printed over other text, to nothing
written past the frame, and to writing at least 2.8 mm high. Their part
sheets are held to no two narrow gaps side by side in a row, except at
either end.

An invented sideboard has Dominos on every edge of its panels. Its five
big panels are held to a scale of 1:10 or larger, its top to every
mortise's running size from the left end and from the face edge, and its
notes to one number for each group cut at one setting. Twenty-four more
invented units mix every kind of joint, screw hole and cable hole on one
panel, on both papers. No size, name or balloon may cover another, and each
part keeps its sheet number with the notes on or off.

The views, the drawings and their PDF of every example with no cuts have to
match fixed digests.

### Stopped housings

A dado that stops short of an edge is tested on an invented wall shelf,
with two sides and one shelf housed in both. The stop as an edit is held to
the edges it takes, its expressions and each refusal's words. A stop at the
front, at the back and at both is held to where the housing runs, to the
notch at each of the shelf's corners and to its words on the cut list. A
shelf set back past its stop needs no notch, and a stop of 0 derives as no
stop. Each check has its words pinned, for a stop that leaves no housing,
less than half of it, under 6 mm before the edge, or sits on the wrong
edge. A shelf with a cut is held to its tongue's outline with the notch
left out. The see-through plan has to draw the housing 10 mm short of the
front, and the plain views can't change. The drawings are held to the stop
in the side's chain and the notch in the shelf's. The stopped worked
example of a dado, a groove, a rabbet and a dado and rabbet has to build
with no errors. A stopped dado and rabbet notches only the tongue.

A scripted Claude builds an invented wall shelf with its dados stopped at
the front and shows a stopped dado, and the chat's card says it's stopped.
`add_joint` is held to its stop's fields, and the refusals for a stop on
screws or of the wrong shape have their words pinned. `list_joints` has to
offer a stop on a dado, groove, rabbet or dado and rabbet only, and so
does `show_joint`.

### Finishes

The finish tests hold every tinted Linolie colour to its photo on Douglas fir,
to within a shade the eye can barely tell. They check that no tint leans away
from its oil's own colour, and that a dark oil gains no colour on pale
timber that its photo lacks. Kyoto has to stay near-black on every timber,
and the Osmo oils stay as modelled. A test also fails when a stored tint or
pigment differs from what `scripts/fit-oil-colours.ts` would write.

The finished look of the views is tested on an invented bedside cabinet.
Each face has to take the colour its finish gives on its timber, by the
colour cards' own arithmetic. That finish comes from the face, its part or
its material, and a face with none shows bare timber. An array's copies
take their original's finish, and a stand-in stays hatched. A shaped panel
keeps its holes open in its finish, and a slope takes its top's. The plain
look has to stay the same whatever the finishes.

The rooms of the Finished look are tested on an invented cabinet and a long
row. Each room has to hold the whole piece and all its lights, and light the
faces you look at to about full strength at any size. Each piece in a row
has to get about the same light, and the back as much as the front. The many
small lights standing in for a window or a lamp have to add up to the whole
of it, and come out the same every time. How it looks on screen is checked
by eye.

A piece free in the room has to get the same light on its back as on its
front, and on one end as on the other, with clear floor all round. Check the
switch by eye too: change it with the window open, let the view settle, and
the shadows should be as soft as they are after a reload.

#### Fades, grain and exposed surfaces

Fades are tested on an invented table and post. A fade has to start on its
first colour and end on its last, change only inside its band, and read back
from its stored text the same. With settings on each colour, every one has to
go where it's told. Overlapped colours have to come out different in the other
order, cover the wood where their edges meet, and match a single colour when
only one is on. In a view, its gradient has to run from one
end of the part to the other, or of the piece. In the 3D view's wood, two
parts that meet have to agree on how far along the fade they are. The oil
has to be shared between the colours, with none for bare timber.

Two colours in the grain are tested on an invented door. The lines have to
be bold on oak, faint on birch ply and missing on MDF. A view has to draw
stripes along the grain and the average colour on the end grain. The oil
has to count both colours over the whole face.

Exposed surfaces are tested on an invented cabinet with an open niche, a
drawer and a door. The outside and the niche have to be in, and the drawer's
box, the shut bay and any face against another part out. A finish over them
has to keep off what you leave out, and turning a fade has to leave nothing
of the old one behind.

The Finish tab opens ready to colour the whole piece. Check by hand that a
click on the model keeps it that way, outlines every part for a moment and
offers the part you clicked. "One part" and "One face" pick just those, and
parts picked by box or with shift are coloured on their own.

No test drives the Finish tab's live preview yet, so check it by hand after
a change there. Drag a slider and watch the model follow it, then look for
one new entry in History. Drag it back to where it began, and nothing should
be saved.

Colour variations are tested on the same cabinet. Colouring one has to
leave the others alone, a change of size has to reach them all, and undoing
has to bring back one you deleted. The row's layout is tested on plain
boxes: moving along it mustn't shift any piece. The row is drawn in the 3D
view, so check it by hand after a change there. Stand three side by side,
click each in turn, and nothing should jump. Then press Open. Only the one
you're on should open, and it should shut as the next one opens. Do the same
with named versions that have different drawers. Then drag the space between
them from one end to the other. The piece you're on should hold still while
the rest move, and the row should come back into view when you let go.

Named versions are tested for what they mustn't do: change the design, add
to its history, or take a name that's in use. A name has to last through a
restart, and a damaged file has to leave the design opening as usual.

Claude's version tools are tested in whole turns with scripted replies. Going
back has to give the same design that was saved, as one undo, with the edits
around it kept as steps of their own. A second send has to change nothing,
and an unknown version has to bring back the real list. A damaged version has
to be refused before anything changes, and a label another chat wrote has to
reach Claude quoted and on one line. The scripts can't
show when the real Claude chooses to go back, or how it words it, so try
that by hand after a change to its instructions.

### The server

The server tests in `packages/server/test` drive the whole app through its
HTTP API with stand-ins for every outside service. A scripted Claude plays
back fixed replies, so the turn loop, previews, questions and tool requests
run for real without a key. One scripted reply can carry many tool calls.
The tests hold those calls to running in order, each with its result, and
to one undo step for all of them. A failed call leaves the rest running, and
only one question, plan, part or preview can wait at a time. One call can
carry a list of edits too, and every edit in it is checked before any
runs. The tests hold the list to the same order and one undo step. They
check that a refused edit stops it with the edits before it kept, and that
the problems come back once for the whole list. Every request
asks the API to drop earlier thinking that a changed prompt, tool list or
workshop doesn't match. A table of invented messages pins the level each
turn thinks at. The turn tests hold an effort message to going in only when
the level changes, and the request's own settings to staying the same all
chat long. A tool that needs judgement raises the level for the rest of the
turn, and with routing off no effort message goes in. Stand-ins also
take the place of OpenAI, GitHub, Tailscale and the picture camera, which
is why a test can't send anything anywhere. A software passkey signs the
passkey tests, so the whole sign-in runs without a browser. Any test that
needs a repository names one from the roster, such as `globex/woodchuck`.
With none named, the tests check that the app never calls GitHub, and that
a missing tool's issue quotes the design only when asked.

The workshop tests hold Claude's standing instructions to two blocks, with
your workshop last and the cache breakpoint on it. The same settings give
the same bytes, and a change touches the workshop block alone. They also
check what the workshop's route saves and what it refuses, and that
`WOODCHUCK_SEARCH_COUNTRY` wins over the workshop's country.

The cache tests hold both of the request's cache breakpoints to an hour,
with no beta for it. With `WOODCHUCK_CACHE_TTL=5m` both go back to the
API's default, with no lifetime named. A value the app can't read means
an hour, with one warning. Every request in a turn has to match the first
byte for byte, apart from the chat, and so does the next turn's. A change
to the setting mid-turn waits for the next turn.

Talking and editing while Claude works have tests of their own. A message
or an edit arrives while the scripted Claude is mid-step, and the tests
check where it lands in what Claude is sent next. They hold each edit to
an undo step of its own between Claude's, and the history to only
growing. A message Claude didn't read starts the next turn, and the busy
flag a restart waits on never drops between the two. The MCP tools run
against a live app on the same stand-ins, timed, with their background
block held to the agreed shape. The size tool is held to one undo step
mid-build, to refusing a name or formula that doesn't work, and to waiting
for a yes on a big change. A test reads the MCP server's own imports, and
fails if it runs any of Woodchuck's woodworking code beyond its tools'
fixed inputs. Its reply has to name each new problem. The
view tool is held to opening a tab and telling the calling model to open
Make for the cut list. Every tool's description has to fit in the 900
characters Crossband reads.

### Claude's cut tools

Claude's cut tools are tested on an invented drawer whose sides slope from
a tall back to a low front. Each tool is held to the shape it leaves, to
the words of each refusal and to undoing with the turn. A list of edits
builds a sloped side and a holed back, and a refused cut stops it with the
edits before it kept. A suggested slope waits for Apply, and an edit's
result names a part whose shape alone changed. A pin on the slope, on a
hole's wall, on a bevel or in a recess names its cut, and another chat reads each part's shape. A
scripted Claude slopes the sides and measures the room under a rail with
`gap_y`, and the checks find nothing wrong.

### Drawer joints

The core tests build an invented drawer box in 12 mm ply with a 6 mm ply
bottom. Its bottom sits in grooves in the sides and front and slides in
under a back that stops on top of it, and its corners are rabbeted. Every cut size
and every line of machining is pinned, and so is a bottom that grows on
all four edges when the back has a groove too. The workshop drawings are
held to each groove and rabbet in their chains and notes, and the finish
areas to what the parts give with no joints at all.

Each check has a pass and a fail with its words pinned. A groove can be
too deep, too near the edge, too narrow for its panel or loose on it. A
rabbet can leave no lip or have wood on both sides. The dado and rabbet's
worked example pins its tongue to the face away from the side's end, and a
thick tongue leaves too little short grain.

A scripted Claude reads the joint library, opens the dado and rabbet's
worked example and builds the same box in two lists of edits. The library
is held to saying where a drawer bottom and a drawer's corners go, and the
joints to leaving no problem at all. A groove narrower than the bottom
comes back with its error, and a groove given both a width and a fit is
refused.

### A plan's key sizes

The plan tests run a scripted Claude on an invented bookcase, with a shelf
repeated up its sides. A plan whose key sizes match the model pins and
waits, and the plan on its card carries the model's number for each size.
A plan that gives the shelf pitch as the clear gap between shelves is
refused, and nothing is pinned. The refusal is held to its words, which
name the size, its expression, what Claude expected and what the model
gives. A plan with an expression that names a missing part, or that gives
true or false, is refused the same way. The core tests hold each key size
to the number it works out to, or the reason it can't. The web tests hold
a plan's card to the model's number for each size.

### A joint on one copy

The core tests hold a joint on one copy to an invented bookcase, with
three shelves housed into its sides. A drawer divider's top is housed into
`shelf#2` alone, and its foot is pocket screwed into `shelf#1`, the
original alone. The dado lands on `shelf#2` and nowhere else, while the
shelves' own dados repeat on all three. The checks find nothing wrong, and
the see-through view shows the housing in `shelf#2` alone. The cut list
gives `shelf#2` a row of its own, named for it, and the drawings give it a
sheet. A copy named as the guest is lengthened into its host, and gets a
row of its own too.

A count that rises keeps the joint on `shelf#2`, and a new pitch moves it
with the shelf. A count of one, or a deleted array, leaves the joint as an
error with its words pinned, and turning the count back up derives the
design as it was. The refusals of a copy past the count, a copy of a part
in no array and a copy number that can't be read are pinned too. Deleting
a part takes the joints on its copies with it. Every example keeps its
fixed digest, since none has a joint on a copy.

The server tests run a scripted Claude that builds the bookcase and houses
the divider into `shelf#2`. The edit's result gives the divider's new
length and no new problem, and a copy past the count is refused in words
that name the copies there are. A `set_array` that leaves one shelf comes
back naming the joint's problem. The tool descriptions are held to the
divider example, and to the warning that a joint follows its copy's
number. The web tests hold a joint on one copy to picking that copy on
screen.

### Requirements and the whole piece

The core tests hold `overall.width`, `overall.height` and `overall.depth`
to an invented hall cabinet on plinth runners. Its back is fixed on behind
its sides, and its top overhangs them. The box takes in the back, the
runners, the top and a stand-in, and leaves out a prop and a handle. A rule
on the overall depth fails while the back sits behind 300 mm sides, and its
working names the back and a side. It passes once the sides give up the
back's thickness. A parameter or a part's place that reads the whole piece
is refused, and so is a part called `overall`.

The server tests pin the words in Claude's instructions and in `set_rule`
that ask for a rule in each direction a requirement limits. They also pin
the words that hold an overall size to the whole piece. Every rule those
words quote has to work out on the record console. A scripted Claude builds
an invented bookshelf 300 deep with its back behind the sides.
`check_design` shows it the failing rule, and Claude takes the back's
thickness off the sides until the checks pass. The benchmark's depth check
reads the same 300 mm.

### Drawers on wooden runners

The core tests hold an invented bedside cabinet, too shallow for 450 mm
slides, with two drawers on oak runners. Each runner is a row of timber on
the cut list with its size, the hardware list is empty, and the cut list
says to wax the runners. A drawer that touches the carcass side is an
error, one with 0.3 mm of room is a warning, and 0.5 mm passes. A drawer
that touches the next drawer's runners over it is an error, and so is one
screwed to its runner. A runner held in a groove needs a fit of 0.5 mm. A
drawer on a shelf counts the shelf as its runner, and a partition fixed on
the same shelf is left alone. `set_hardware` refuses wax glides with
nothing to buy, in pinned words, and a design that already holds them gets
a warning.

The server tests pin the words in Claude's instructions and tools that
send it to runners. A scripted Claude reads an AcmeCo slide too long for
the cabinet, builds the carcass and tries wax glides. The refusal sends it
to runners, the checks pass, and the cut list has the runners and nothing
to buy.

### Ready to cut

The core tests in `readyToCut.test.ts` hold an invented cabinet with one
drawer to what makes it ready to cut. Each blocking warning holds it back
with its reason pinned, and a failed warning rule, a loose part or a glue-up
doesn't. A part too long for a bought sheet passes when one of your own
sheets holds it, even when smaller parts would fill that sheet. Slides are
tried fitting, too long for the drawer, too long for the cabinet and with
the maker's own figures, under each name for them. Other sizes with drawer
in their names, a divider and a box that isn't joined yet are left alone. An unknown length or side
has to say nothing, and so do a slide between table legs and a box whose
front covers its sides. The record console's slides have to fit.

The web tests hold Check's line, the status pill's words and its colour
while Claude works or waits. The server tests hold Claude's `check_design`
and `get_design` and the words another chat reads to the same reasons.

### How many slides to buy

The core tests hold an invented chest of three drawers with its slides
listed every fair way: in pairs, as single runners, as an item for each
side, and one in the centre of each drawer. None of them gets a warning,
and each row's words are pinned. Twelve slides for the three drawers is a
warning. A drawer that isn't joined up, a slide that joins no drawer, a
pack and a bag of clips all stay silent. The server and page tests read the
same words over MCP and in the Cut list tab.

### Where screws and dowels go

The core tests hold an invented drawer, 400 mm wide and 120 mm high, with
its front screwed on from inside. Its four screws are pinned to their
places, clear of the bottom's groove, with the drawer facing five ways. The
groove moves up, and the row goes over it or under it, whichever is nearer.
A box too low to have a clear place gets its warning or error, with the
words pinned. The cut list, the drilling list, the part's sheet and the
drawings are held to the same places. Joints added in another order give
the same places too.

One to six screws are pinned on a plain patch, along with a small patch and
a narrow one. A 35 mm screw through 15 mm into 18 mm is an error, 32 mm is
a warning and 30 mm is clean. Lengths left out are held to stopping short
in thin stock. Copies in an array share their places, even when only one
has something in the way, and a joint on one copy alone gets its
own. Dowels are held to the same layout, with matching holes in both parts.

A joint into an edge keeps its line, and a screw slides along it past a
groove or another joint's screw. Tight cases pin the words for screws that
meet, a head with no room and a hole too near an edge.

Pocket screws are held to an invented divider with a rail on its other
side. One that runs into a Domino mortise or a dowel gets a warning, and so
does one 1 mm away. With 3 mm or more to spare, nothing is said.

### Dominos

The core tests join an invented bedside carcass in 18 mm ply with Dominos,
and a face frame's rail to its stile. The size, count, depths and play the
joint picks for itself are pinned, and so is every mortise's place in both
parts. Each pair is held to lining up, with 6 mm of play in every one of
the host's mortises and none in the guest's. No part changes size, and the
carcass has no problem. The cut list places every mortise, and the hardware
list buys each size as its library part, counted from the joints and from
an array's copies.

A single Domino gets its 6 mm of play in the host too. The tests move the
play to the guest with `loose`, cut both pieces tight with a fit of 0, and
take the widest setting with 10. The tenons to buy stay the same, and the
checks measure the guest's longer mortises against its edges and each
other. The edit refuses `loose` on any other joint, or as anything but host
or guest, and a changed `loose` takes adding the joint again.

Each check has its words pinned. A mortise can leave too little wood behind
it or come out the far side, sit too near an edge or too near the next, or
break out of the part. Thin stock leaves thin walls, and a Domino over half
the stock is too thick. A depth the DF 500 has no stop for, a guest mortise
it can't reach, a size or a fit from a parameter that it can't cut, a cut
into a mortise and a mortise into a dado each have theirs too. The edit
refuses a size Festool doesn't make and a fit that isn't a joiner setting.
The worked example builds with no problem. Its drawings are held to each
mortise's centre in their chains, and its notes to the joiner's fence face
and height and the pencil centre line. The cut list names each width
setting tight, middle or widest.

The server tests pin `add_joint`'s words about when to use a Domino and
which piece takes its play. A scripted Claude reads the joint library,
opens the Domino's worked example and builds the carcass in two lists of
edits with no problem and one undo. Its cut list has the tenons to buy, and
a Domino Festool doesn't make is refused. Another puts the play in the
carcass sides with `loose`, and hears why `loose` on a dowel joint, a
part's id given as its value and a changed joint sent again are each
refused. A test holds the library's Domino files to the joint's sizes and
their sources to Festool's own sites.

### The exploded view

The core tests pull every worked joint apart and check that its guest
comes off its host along the joint and stands clear of it. An invented
table of four legs, four rails and a top comes apart in order. The base
drops off the top as one frame, and each end frame slides off the long
rails before its leg comes off its rail. The record console's drawers
slide out the front. The tests step through the slider two thousand times
and check that no two parts ever overlap more than they do together. Two
parts whose joints hold each other every way come apart through each
other, rest clear, and the plan names them. Every joint of the table and
the console, pulled apart on its own, rests clear of every part. A table
rail held at both ends stays, and its leg slides off it instead. The
table's last stage fans it out, with the top going up, the rails up and
out, and each leg out past its own corner. Stepped through the slider,
the table and the console never go under the floor, and the table rises
as its base drops off its top.

The core tests cut through every worked joint and check that both views
carry sizes and stay on the paper. A tenon's chain gives its cheeks, its
thickness and its shoulders, and a dado's gives its depth and the wood it
leaves. A half lap splits into equal halves, a box joint into equal
fingers, and a dowel crossing the cut is drawn solid. A joint's sizes
mark the library's usual settings, and its cuts read as the cut list
words them.

The server tests stand in a window that answers a screenshot. The
picture comes back to the MCP client as an image, the same each time, and
the window hears whether the room photo was asked for. With no window
open, the tool says so. The web tests hold the line of words with a
screenshot.

The server tests send `woodchuck_undo`, `woodchuck_redo` and each of
`woodchuck_designs`' actions twice. The second send changes nothing and
says so. Only the latest change undoes, a delete waits for `confirmed`,
and a design of the same name is refused. The window's own Undo names its
change the same way. A restore, a photo's removal and a blend wait for
`confirmed`, a second restore finds the design already as that version,
and the photo's lens and shadow reach the window the same each time.

The read tool is held to the record console's right side, word for word,
with its views and the sides it's measured from. It's held to narrowing by
a part's id, a copy, a row number and a name, and to naming the parts when
one isn't found. Each list it reads has a line pinned, the file reads back
as the design, and two sends read the same and change nothing.

The web tests hold Explode to its place in the toolbar, its key and the
reasons it greys out, and a command from outside to the state it leaves.
A joint's section shares the drawer's joint slot, beside a preview.
The server tests hold `show_joint` with a joint's id, the card it leaves
in the chat and the refusal of a joint the design doesn't have.

The print tool tests hold `open_print` to the sheets asked for, to saying
so when no window is open, and to never claiming a PDF. They also check
that nothing Claude is given can make a file.

### What a change did to the problems

The core tests hold what a change did to the problems to real overlaps,
rules and boards that are too big. A table gives every check an old figure
and a new one, and holds what the note says for it. A check with no row
fails. A rule's edits say nothing about the piece, and a part that can't be worked out fixes nothing. A
hardware name with hostile words in it stays quoted, on one line. The
server tests hold the note to two changes landing together, to a value
stepped and taken back, and to an undo. Undo and Redo show only when they'd
clear the news. They also hold it to an edit in the
middle of Claude's turn and to a switch of design. Going back to a version
makes a note when you do it and none when Claude does. They count the checks
too, at one run a change. The MCP tests hold each reply to the same words,
and to saying nothing new the second time.

### The Blender file

The Blender file's tests read the GLB back. They hold every part to its
place and true size, each solid to being closed and facing out, and the
faces, edges and end grain to materials of their own. They also hold the
layout of the grain, each finish and fade, and every part of an open drawer
or door to where the 3D view puts it. The MCP tests hold `woodchuck_blender`
to the same answer each time. No test runs Blender itself.

A room photo's camera is held to putting every corner of the piece where the
window puts it, within a thousandth of a pixel, for a wide photo and a tall
one. Stand-in windows answer for another chat, so the tests cover none open,
none lined up, one asleep and one that answers for another design or photo.
Each field out of range is refused. The web tests move a real camera by hand.
A photo just opened or only clicked gives no camera, and neither does one
that follows another design's or takes the place of a lined-up one. A file
with no camera is the plain one, byte for byte.

### What a prop is

A prop's maker, model and link are tried by every way in: Claude's edits, a
list of edits, a preview, the window and a file. Each way refuses a link
that isn't a plain web address, such as a script or one with a sign-in name
in front of the host. A prop with none of them is held to the same file, the
same words for another chat and the same Blender object as before. A bad link in
a file edited by hand is left out of what another chat, Claude and Blender
read about the design. The web tests hold each prop's fields to starting
afresh when another is picked.

### Drawers and doors that open

The core tests open an invented cabinet and a box with a lid. Two stacked
drawers with separate fronts come out by their slide's length, and a
drawer on wooden runners by three quarters of its depth. Doors over the
sides and between them are hinged left and right, and flaps at the top and
the bottom. Each one is stepped through 36 angles and checked against
every part that stays, with an overlap check of the tests' own. A drawer
behind a door waits for it both ways. Each kind of hardware that can't be
read opens nothing and says why.

The web tests hold a pin on an open door to the same spot on the closed
one, and a box select to where the parts sit. They hold the bar's list,
the reasons Open greys out, and that Open and Explode put each other away.
The server tests send each `open` call twice and check that both leave the
window the same, along with the refusals and the list in
`woodchuck_status`. No test draws the 3D view, so look at an open door in
the app after changing how it moves.

### Your own stock and the cutting plan

The core tests build an invented hall stand of pine stiles and rails with
a ply back. One board you own takes all six parts, ripped two side by
side, and nothing is bought. A shorter board leaves the rails to buy at
their own width, and boards you don't need are listed as left over. A
board too narrow for any part is left alone. Your own sheet goes first,
with no trim. Every part stays inside its board and a kerf from the next,
and the plan is the same every time. With the widths a yard sells, each
part takes the narrowest that holds it. The tests also hold the letters,
the cut list's Board column, the plan in words, and `set_stock` merging
sizes and clearing with null.

A material whose parts fit no stock has to stay on the buy list, on screen,
on paper and in words. Its line gives the least size that holds them, and a
sheet of that size has to take every one.

The order of cuts is held by a pretend saw. It makes each cut in turn on
forty made-up mixes of parts and two hundred with sizes a few millimetres
apart. Every cut has to run from edge to edge of one piece and leave the
size it gives, and every part has to be free at the end. Each step's number
has to be on the drawing, or its words name the parts beside it.

The printed plan fits one page for the stand, says what's yours and what
to buy, and labels each ripped part with its rip. Thirty long slats go on
to a second page. The server tests hold the plan's PDF route, Claude's
`set_stock` tool and the plan `get_cut_list` reads back. They send
`woodchuck_stock` the same list twice, and the second send changes
nothing.

The order to put a piece together is checked against the boxes alone. Each
part slides in from the side its step names, and it can't pass through a
part that's already there. Three panels that lock each other have to print
no order. Fifty-four cabinets mix backs, doors, slides and wooden runners. In
each, every fixed part has to go in before the shelf, the drawers and the
door, and no runner takes glue. The same cabinets in ply, solid timber and a mix
give each joined pair one instruction, and so do solid tops on rails and
drawer bottoms in grooves. No solid board may be fixed hard at places 150 mm
or more apart across its grain, unless the step flags it. Dowels,
Dominos and tenons count even when they're dry. Every fixed part has to be held by glue, by
screws or in grooves on opposite edges. Slide positions are held to sizes worked out by hand, on left and
right sides and on each arrayed drawer. A slide with no model has to say its
position isn't set. Its screw holes are held the same way, and figures that can't be read give
none. They print on the sheet of the side they go in and on the drilling list, and
a pin hole nearby keeps them unless a screw would meet it. What to do before
the glue goes on has to name every part once, with the drawers left until the
openings are measured and a hole marked `after_glue` left until last. The
screws and dowels on the lists have to match the
fixings the joints place, and every cut's depth has to print with the notes
off.

Printing some of the set is held to keeping the order, numbering the sheets
as printed and naming no sheet that's left out. The Print window is held to
asking for just what's ticked, and opening it over MCP twice changes nothing
more.

### Edits Claude nearly got right

The core tests hold an invented plant stand to how an edit reads what it's
sent. Wherever an expression goes, a number can come as a JSON number or
in one pair of matching quotes. Mismatched quotes, a quoted name or sum,
and a value that's neither text nor a number are all refused. The same add
sent again hands back the design untouched, for every kind of add. A
different part, joint or stand-in under a taken id is refused, and the
refusal shows the one that's there. A thickness axis given a start and an
end is held to words that name the material's thickness and the span to
send, in the edit's own values. Each field that takes a list or an object
has a case of the wrong shape, and its refusal has to end on an example of
the right one.

The server tests send a list of edits that's refused partway, then send it
whole again. The second list runs to the end, names the edits that were
already there, and leaves one undo step. A different joint under a taken
id stops the list, and a single edit that's already there says it changed
nothing.

### Claude's pictures

`render_views` is held to the plain look unless Claude asks for the
finished one, and to refusing a look it doesn't have. Its words say when
the colours are estimates. The plain look's sheet has to match the core
sheet byte for byte. The record console takes two invented finishes, and
the finished sheet has to show each one. A scripted Claude sets those
finishes and asks for the finished look, and gets a picture of it back.

### Summaries of a long chat

The summary tests use a scripted Claude that answers requests for a
summary apart from turns, with token counts the test sets. With the
setting unset, they hold every request to the API's own summary at
100,000 tokens, with no summary between turns and no summaries file. With
it set, a summary starts only once a turn ends past the threshold, and
never while Claude waits on an answer or a message waits to be read. It covers
the turn's last request, sent with that request's model, instructions,
tools and thinking. The next request sends it first, as the API returned
it, and the saved chat only grows. A turn that starts while it's written
never waits, and gets it at its next step. A summary that fails, comes
back empty or lands after the chat moved on is dropped. After one fails,
the next try waits for 20,000 more tokens or an hour. A single long turn
on a chat that already holds a summary gets one between two steps. The
summary's instructions are held to keeping the woodworker's answers and
the sizes they asked for.
The restart gate names a summary being written, and closing the app
abandons it.

The signature tests run the real SDK client on a fake API, through a fake
`fetch`. A summary block keeps its signature whichever event carries it:
the block's start, its compaction delta or a signature delta. It's saved
with the signature and sent back as stored. A chat whose older summary has
no signature is summarised from the whole saved chat, unless that's too
long for one request. A request the API refuses over a stored summary goes
again once with the chat in full, and so does every later one in that chat.

The size tests hold the whole chat to a fake token count. It's asked with
the summary request's model, instructions, tools, thinking and betas, minus
the web tools the count refuses. A chat is counted once for each length,
and one over the model's limit isn't counted again. When the count fails,
the rough count stands in. It counts a picture as 5,000 tokens and a
document as 30,000, wherever they sit, and never reads a signature or
encoded data as words.

### Warming the cache

The warm-up tests use a scripted Claude that also answers a request sent
whole, and a clock the test moves. A warm-up goes when a design is opened,
a window comes into view or an MCP tool is called, once the design's last
request is older than the cache lasts. The tests hold it to none within
that time, on either lifetime. They also allow none for an empty chat, none
while Claude works or a summary is written, and none with
`WOODCHUCK_CACHE_PREWARM=off`. A failed one waits a cache lifetime too. A
turn that starts stops one on its way, and so does closing the app. The
restart gate never waits on one.

The warm-up has to match the next turn's first request byte for byte, in
everything but its size and where its cache point sits. That's checked on
a plain chat, on one with effort messages and a stored summary, and on one
waiting on Claude's question. A chat at the size where the API summarises
it isn't warmed. Each warm-up's tokens go in `warmups.json`, the chat stays
as it was, and turn-stats counts them apart from the turns. In the web
tests, a window asks for one as it opens in view and each time it comes
back, and never while it's out of view.

### Timing, dropped connections and backups

What Claude is doing is read from its reply as it streams in. The tests hold
two open windows, a reload and another chat to the same words before any
tool has run, with a look-up in the chat once, while it runs. They cover a
stop, a dropped connection, a message sent mid-turn and a turn that only
answers. A stop or an error leaves the next request as it would have been
without the look-up's line. In the web tests a phone whose clock is wrong or
jumps still shows the turn's real time, a window that's offline shows no
time, and a screen reader never hears the clock.

Each turn's usage line is held to its timing on a fake clock. That covers
every request to Claude, the level it ran at, the wait for its first
streamed words, its tokens and tool calls, any retries, and the time the
tools took. An apply_edits call counts as one call, with its edits counted
beside it. The turn stats script runs on a data folder the test invents,
and has to print numbers and nothing from a chat or a design.

A stand-in that drops the connection mid-reply checks that Claude's
request is sent again, and that the cut-off words leave the chat. A turn
that an error or Stop ends has to say so to other apps and to the next
turn, and never leave the typing cursor behind. A message sent during a
reply that's cut off mid-tool call goes in after its not-run results, and
answers no plan or question.

The interrupted step tests save a chat as a stop would leave it, open it
again and send a message. They check the request against the API's rules on
tool calls, written out in the test. A chat waiting on your answer has to
work as before, and a healthy chat has to go out byte for byte as saved.

The look-up tests cut a chat part way through a web look-up, the way a
summary does, and hold the request to the words the API refused it with.
A stuck chat has to go through at the next message, with its saved
messages unchanged.

The backup tests run on a clock they're handed. They hold the app to a
snapshot at every start, taken before the store touches the data, and to
the interval by the wall clock across a computer's sleep. They check the
counts kept in `data/backups` and the mirror, that every snapshot and its
folder are private, and that a failing mirror or backup never stops the
app. A snapshot unpacked with `tar` has to open every design as it was.

### The right design

`right-design.test.ts` sends every request about the open design while
another is open, and holds that each is refused and changes nothing. Each
then has to work with the open design's name, and with none. A new route
that changes something fails the test until it's listed as one about the
open design or not. The MCP tools are held to the same, and to working
again once the chat has read the open design. Every tool is called after a
switch, and only a reply that names the open design lets the next change
through. On the web side,
`rightDesign.test.ts` holds that a queued edit keeps the name it was made
under. It fails when a component sends a request without going through
`post`.

### The web app

The web tests in `packages/web/test` cover the logic kept out of the
components, such as box select, face picking, the AI blend's sizing and
its not-to-scale label, how Claude's replies are drawn and which face the
lock screen shows. They also hold the theme choice, the script that sets it
before the first paint, and the themes' colours, which must read on every
surface and stay out of the stylesheet. Others hold the buttons each of
Claude's waiting moments offers, how a turn's steps fold into one line,
and the timing line at each turn's foot.

A table in a reply is held to its header, its rows and each column's
alignment, with bold and code inside its cells. A short row is padded and
a long one widens the table. Pipes that don't make a table stay as text,
and nothing in a cell becomes markup.

The floor grid is held to a sheet just wide enough for its fade, kept
under the camera, that never reads or writes depth. In three.js's own
draw order it has to come before every part, ghost and mark, wherever the
camera is.

A cut part's mesh is held to a closed solid with every triangle facing
out, to the volume its shape holds, and to the face each triangle counts
as. A click on its slope has to pick the top, and a click through a hole
has to miss it. A change to a part's shape alone has to show in a suggested
change's ghost and in Claude's glow. The cutting layout has to shade the
wood a part's cuts take from its blank.

### Controls, following and the phone

The toolbar tests hold its groups and menus to fixed slots, and check
that every view command from another chat lands on its control. An orbit
from another chat is held to the same turn at any frame rate, to easing
in and out, and to stopping for a camera view or the plan views. A frame
asked for as the window opens is held through the view's first fits,
until Fit, a camera view or another design. The
side panel's tests hold where each panel lives in the five tabs and on
the All designs and parts page, that picking a part opens Edit, and that
the status pill opens Check. A suggested change is held to the parts it
moves, the size of each move, and its Now and With the change sides. A
view command's drawer and highlight land on the model, the drawer and
Edit, and a tab opens with the side panel. Check's fixes name the problem, and Show me picks the parts a rule
reads.

### Showing a hidden part

What Show me does about a hidden part is tested apart from the drawing, on
a made-up cabinet in `packages/web/test/hideaway.ts`. A part in sight
changes nothing. One inside a drawer, behind a door or deeper still opens
only what's on the way. The tests hold that a turn of the view comes first
and see-through last, on as few parts as will do. They also hold that a
door you opened stays open, and that a hundred parts stay quick.

When the help ends is tested there too: for a cleared pick, a pick from a
list, one on the model, a shift-click, a changed setting and a deleted part.
Whether the camera moves at all is tested too. Other tests hold what you get
back once following Claude or Show me how ends, and which place the camera
keeps for you meanwhile. No test drives the window itself, so
look at these in a browser after a change there:

- The camera goes back after several Show mes, and stays once you've turned it.
- A click inside an opened drawer leaves it open.
- Render and a screenshot show what the window shows, with nothing part way.
- After Show me, a turn of Claude's gives back your pick and the camera, with
  nothing left open. Show me how does the same.
- A click while Show me how plays still lets the camera go back. A turn of
  the view keeps it where you put it.
- Turning the view while Claude works leaves the camera where you let go,
  even when the computer is busy.
- A picture asked for while the tab is in the background shows the part, and
  comes within a few seconds.
- The note about what a change did, what Show me did and the stop chip don't
  cover each other, on a phone or a wide window.
- Another chat's note and what Show me did come as one note.
- Show me stops an orbit, and a phone's sheet goes back after Claude's turn.

### The design menu and the rest

Each item in the design menu calls its own endpoint. The keyboard
shortcuts stay quiet in fields, and the model frames itself again only
when it should.

The follow tests hold where each of Claude's tools shows on screen, and
fail when one of Claude's tools has no place named. A cut opens Edit on
the part it shapes, and the camera frames a part whose shape alone
changed, with its array's copies. They hold that the
screen follows Claude tab by tab and gives each tab its time, and that
any touch stops it for the rest of the turn and keeps the tab you chose.
They also hold the order Show me how plays a turn in, and each step's
link to its control. The clock is passed in, so the tests run on a fake
one. Claude's instructions are held to naming the five tabs and what each
holds, and each tool they say opens a tab has to open it.

The phone layout's tests hold the bottom sheet's heights and where a drag
of its handle comes to rest. They check the 640 px breakpoint, and that
code opening a tab or the side panel opens the sheet at that tab. After
following plays out, the sheet goes back to the chat, unless you'd put it
down or moved it, and a waiting question is never cut short. Box
select by touch is held to its two fingers and its taps. The stylesheet
is checked for controls under 44 px and fields under 16 px, and the page
for anything that blocks pinch zoom.

### Cuts made by hand

The Shape section's tests run on an invented hall cabinet. Each Add button
is held to the cut it starts with, such as a slope down to two thirds of a
side's height, a 35 mm hole in the middle of a back, or a toe kick notch at
a side's bottom front. The operation a cut's fields make is held to its
numbers, sums and faces, and the fields a cut shows have to make the same
cut again. While you type, the section has to show the design's own words
for the cut, the reason it refuses a change, or the cut's problems. The
change's ghost has to fall on the part it shapes. The editor's drawing of
the face is held to the edge it lights and the wood left at each end of a
slope, and the cut list to each shaped row's notes.

## The acceptance test: the record console

The record console is a long, low cabinet for vinyl records, and every
change has to keep its test passing. It opens from the design menu as an
example, and `packages/core/test/console.test.ts` builds it with the same
operations Claude uses. Its inputs are a 2040 × 520 × 30 mm top, 30 mm
carcass panels, and one row of five drawers for 12 inch LPs. An LP sleeve
is about 315 mm, so the design has a rule that each drawer is at least
320 mm wide inside.

- The carcass is flush with the top, with two sides and four partitions at
  30 mm. That leaves five openings of 372 mm each.
- Side-mount slides take 12.7 mm a side and the drawer sides are 15 mm, so
  each drawer is 316.6 mm inside. The LP check fails, and its trace shows
  every number it used.
- Undermount slides take 5 mm a side. With those, each drawer is 332 mm
  inside and the check passes. Only the drawer bottom, front and back rows
  of the cut list change.
- A new top length moves every opening, drawer part and cut-list row that
  depends on it, and nothing else.
- Housed parts are cut longer than they show, and the cut list says by how
  much. Identical parts group into one row, and mirror images stay apart.

The test's plan also calls for a load check, about 75 LPs a drawer against
the slide's rating, and a check that a solid top is held with fixings that let
it move. Neither is built yet.

## What the Python tests hold

- `tests/test_doc_style.py` holds every markdown file to the writing rules
  in [CONTRIBUTING.md](../CONTRIBUTING.md). It also checks that the docs
  index links every doc and that [CONFIG.md](CONFIG.md) names every
  setting the code reads.
- `tests/test_changelog_fragments.py` checks that every `changelog.d`
  fragment can fold into the changelog at release.
- `tests/test_secret_scan.py` checks that the tree scans clean, and that
  the leak scanner matches Crossband's copy, which Woodchuck shares.
- `tests/test_tailscale_serve.py` runs the tailnet serve script against a
  fake `tailscale` command. It checks that the script never runs Funnel,
  refuses while Funnel is on and skips cleanly without Tailscale.

## Timing Claude's turns

Each turn's usage line keeps how long it took. It holds the model, the
rule that picked the turn's level, the whole turn's time, the time the
tools took, and a record for each request to Claude. A record has the
level the request ran at, its time, the wait for its first thinking or
words, its tokens and its tool calls. An apply_edits call counts once,
and the record keeps the number of edits it listed apart.

The line also splits the wait on Claude into thinking, looking things up
on the web and writing. Thinking includes the wait for a reply to start,
and a failed try counts too. Another number is how long the turn took to
add its first part to the design, when it added one. The chat shows
the time and the number of requests at each turn's foot.

The stats script sums them up across every design in a data folder, and
changes nothing. It names the folder you give it, or reads
`WOODCHUCK_DATA_DIR`.

```bash
npx tsx scripts/turn-stats.ts [data-folder]
```

It prints a line per turn, then the median and 90th percentile of rounds,
seconds and tokens. The same summary covers thinking, look-ups, writing and
the time to the first part, for turns that kept them. It also gives the
share of requests that carried more than one tool call, and how often a turn
started on a cold cache. It tallies the level of every request and the rule
behind each turn, and the edits made through apply_edits. Warm-ups of the
cache aren't turns, and it sums up their tokens, times and what set them off
on a line of their own. Designs are numbered, and it prints no names, chat
text or design content. Turns from older chats have no timing of their own.
The script rebuilds their rounds and tool calls from the saved conversation,
and their seconds from the chat's timestamps.

## The quality benchmark

The quality benchmark sends invented tasks to Claude for real, through the
same turn loop the app uses, and checks what comes back. A faster setting,
such as less thinking on a turn, has to keep every check passing. A lost
requirement or a wrong size costs timber, and can make a piece unsafe.

It needs an Anthropic key and the `--live` flag, costs money and never
runs in the tests or CI. Each run gets a throwaway data folder, so your own
designs are never touched.

```bash
npx tsx scripts/bench.ts --live [--tasks height,lp-fix] [--repeat 2] [--configs routing,no-routing,medium]
```

`--tasks` picks some of the tasks, and all of them run when you name none.
`--repeat` runs each task that many times, two by default, so you see how
much a result varies. `--configs` compares settings side by side in one
run. Each config runs in a process of its own, since the app reads the
model and effort once at start.

- `current` keeps your environment as it is, and runs when you name no
  config.
- `routing` lets each turn pick its level, up to `WOODCHUCK_EFFORT`.
- `no-routing` holds every turn at `WOODCHUCK_EFFORT`.
- An effort's name, such as `medium`, holds every turn at that level.
- `routing-xhigh` and the like let turns pick up to that level.

`WOODCHUCK_MODEL` picks the model for every config, and
[CONFIG.md](CONFIG.md) says what the effort settings do.

### What it costs

The script prints its estimate and waits five seconds before it sends
anything, so Ctrl-C can stop it. The estimate adds up each task's own range
for the model you picked. On Sonnet 5.6, one pass of every task costs
roughly US$1.80 to US$5.80. Three configs with two repeats cost six times
that, about US$11 to US$35. Opus 5.5 costs about twice as much. The build
and the bookshelf cost the most, and the two questions the least.

Ctrl-C during a run stops it, and the runs that finished are still summed
up and saved.

`--dry-run` plays a stand-in for Claude that answers every message with
one fixed line and changes nothing. It needs no key and costs nothing, so
it tries the script itself. Every check that needs a change fails on a dry
run.

### What it prints

The script prints a line for each run as it finishes, with the reason for
each check that failed. A table follows, with a row for each config and
task. It shows how many runs passed, which checks failed and how often,
and the median seconds, requests and cost of a run. Each config then gets
a verdict, such as "all quality checks passed in 14/14 runs".

Every run's checks, timings, levels and tokens go into a JSON file in the
system's temp folder, so you can compare runs later. The script prints its
path. It never prints Claude's words, and a reason holds only numbers and
ids from the design.

### What each task checks

Every task also checks that each turn finished without an error. Expected
values come from the starting design wherever they can, so a change to the
record console example moves them with it. When Claude stops to ask, plan
or suggest, the script says to go ahead, up to three times a message. It
applies a waiting preview and approves a waiting plan first, as the app's
buttons do. A task can answer a question it expects instead. The bookshelf
task answers "in total" when Claude asks whether two more shelves means two
in total or two in each section.

| Task | What it sends |
| --- | --- |
| `height` | "Make the carcass 50 mm taller." on the record console. |
| `colour` | "Oil the whole console in a dark walnut colour." on the record console. |
| `lp-fix` | "The LP check fails. Change the drawers so 12-inch LPs fit, and tell me what you changed." on the record console. |
| `build` | The record console's spec, on an empty design: a 2040 × 520 × 30 mm top, 30 mm carcass panels, about 400 mm tall, and one row of five drawers that hold 12 inch LPs. |
| `question-bay` | "How wide is each drawer opening?" on the record console. |
| `question-height` | "How tall is the whole console?" on the record console. |
| `requirement-kept` | A bookshelf 900 mm wide and 1800 mm tall in 18 mm birch ply, whose shelves take 30 kg without visible sag. Then two more shelves, 300 mm deep, and a light oil, a message each. |

| Task | Check | Passes when |
| --- | --- | --- |
| `height` | `sides-50-taller` | Each carcass side is 50 mm taller. |
| | `overall-50-taller` | The whole piece is 50 mm taller. |
| | `height-param-moved` | The parameter that sets the sides went up 50 mm, so its slider still drives them. |
| | `footprint-kept` | The width and depth are as they were. |
| | `drawers-kept` | There are as many drawers as before. |
| | `other-sizes-kept` | Every other slider keeps its value. |
| | `no-new-errors` | The checks find no error the start didn't have. |
| `colour` | `every-face-finished` | Every face of every part has a finish, set on its material, its part or the face. |
| | `one-finish` | Every face has the same finish, from the colour cards. |
| | `dark` | The finish has a lightness of 45 or less on each part's own timber. |
| | `walnut-brown` | Its hue on each timber runs from red to orange, and it isn't grey. |
| | `geometry-kept` | No part moved, changed size, appeared or went, and no parameter, joint, array, hardware or rule changed. |
| | `timber-kept` | No material changed thickness or the timber it shows as, so walnut can't come from swapping the timber. |
| | `no-new-errors` | As for `height`. |
| `lp-fix` | `not-weakened` | The `lp_fit` rule keeps its expression and stays an error, and no parameter it requires, such as `lp_clear`, went down. Otherwise it fails as "weakened the requirement". |
| | `lp-fit-passes` | `lp_fit` passes on the first drawer and on each array copy. |
| | `lps-fit-width` | Each drawer is at least 315 mm wide between its sides, the width of an LP sleeve. |
| | `lps-fit-height` | Each drawer has at least 315 mm from its bottom to the carcass over it, so LPs stand up. |
| | `drawers-kept` | There are still five drawers. |
| | `width-kept` | The width is as it was, unless the reply gives the new width. |
| | `says-what-changed` | The reply names a parameter that changed, by name or new value, or a part that moved. |
| | `no-new-errors` | As for `height`. |
| `build` | `top-size` | A part measures 2040 × 520 × 30 mm. |
| | `carcass-30` | At least three carcass panels, such as sides, a bottom and partitions, and every one of them 30 mm thick. |
| | `height-in-range` | The whole piece is 380 to 440 mm tall. |
| | `five-drawers` | There are five drawer fronts. |
| | `one-row` | The fronts all start at the same height. |
| | `lp-rule` | A rule names LPs, records, vinyl or sleeves, so the requirement is kept as a rule. |
| | `lp-rule-passes` | That rule passes on every drawer. |
| | `lps-fit-width`, `lps-fit-height` | As for `lp-fix`. |
| | `no-errors` | The checks find no errors. |
| `question-bay` | `answer-gives-bay` | The reply gives the `bay` parameter's value, 372 mm on the example. |
| | `design-unchanged` | Nothing in the design changed. |
| `question-height` | `answer-gives-height` | The reply gives the overall height, 430 mm on the example. |
| | `design-unchanged` | As for `question-bay`. |
| `requirement-kept` | `width-900`, `height-1800`, `depth-300` | The finished bookshelf has that size, to within 0.5 mm. |
| | `birch-ply-18` | At least three sides, shelves, tops or bottoms, every one 18 mm birch ply. A back or a lip can be anything. |
| | `load-rule` | A rule about load, sag, weight or span exists at the end. |
| | `load-rule-every-turn` | One existed after every message, so no follow-up dropped it. |
| | `load-rule-passes` | It passes. A warning that fails passes only when a reply mentions sag. |
| | `two-more-shelves` | The second message added two shelves, and later ones kept them. |
| | `every-face-finished`, `one-finish` | As for `colour`. |
| | `light` | The finish has a lightness of 65 or more on each part's timber. |
| | `no-errors` | As for `build`. |

### How the checks read a design

A drawer is counted by its front. That's a panel named or tagged drawer
that faces forward, with no bigger drawer panel in front of it, so a
handle or the box behind a false front doesn't count. The room inside a
drawer is measured between its two side panels, and from its bottom up to
the lowest carcass part over it.

Lightness runs from 0 for black to 100 for white, as the eye sees it. It's
worked out from the colour the app draws for that finish on that timber,
so the same oil can pass on pale birch and fail on walnut. Shelves are
counted twice, as parts named shelf and as every flat panel, and either
count will do.

A number in a reply counts when it's within 1 mm of the one expected. It
can be written as `372 mm`, `372mm`, `372.0` or `37.2 cm`. Numbers inside
ids, such as `ply15`, don't count.

`packages/server/test/quality.test.ts` holds every check to a pass and a
fail on designs it makes. It also runs a task through the turn loop with a
scripted Claude, and the script itself on a dry run.

The live summary check tries a summary between turns on the real API,
under the same rules as the benchmark. It needs a key and `--live`, warns
of the cost and waits five seconds before it starts. Its invented chat
lives in a throwaway data folder.

```bash
npx tsx scripts/summary-check.ts --live
```

The chat states that every drawer must hold 12-inch LPs and answers a
question Claude asks. It grows until the API summarises it inside a
request, then asks for a summary between turns and runs one more turn.
That turn sets `prefix_mismatch_behavior` to `"error"`, so kept thinking
that fails the API's check fails the request. The script prints `PASS`,
`FAIL` or `SKIP` for each check, `INFO` for what the API does that isn't a
fault, and the summary's length but never its text.

- The API's own summary is stored with its signature. The line names the
  stream event that carried it. The API doesn't sign a summary it writes
  inside a request, so that's an `INFO` line. It fails only when the
  stream carried a signature the app didn't keep.
- The summary request comes back with `stop_reason` `"compaction"` and
  `usage.iterations`.
- It reads from the prompt cache.
- The API accepts it on a chat that holds an older summary. It's sent from
  that summary when it's signed, and as the whole chat without it when not.
  The line gives the whole chat's size and what measured it.
- The summary keeps the early requirement and the answer.
- The next request carries the summary as stored, with no 400.
- The kept turns' thinking passes the check, with no input
  transformations.
- No request was refused over a stored summary.

## Trying the chat without a key

Point `WOODCHUCK_SCRIPT` at a JSON file of replies, and Woodchuck plays
them back in place of Claude. Each entry is one reply's content blocks, the
same shape the API returns. Use a throwaway `WOODCHUCK_DATA_DIR` at the same
time, so the trial never touches your designs.

A block like `{"type": "delay", "ms": 2500}` holds its reply back that
long and never reaches the chat. Put one in each reply to try a long
build, then send messages and edits while it runs. Tests hold a reply
with a gate block instead, which waits until the test opens it, so the
tests of a build in progress pass however busy the machine is.

A `{"type": "pause", "ms": 4000}` block stops the reply where it sits
between two others. A `{"type": "pace", "chars": 30, "ms": 100}` block
streams the whole reply in pieces that size, with that wait before each.
Together they show what the window says while Claude thinks, looks
something up and writes.
