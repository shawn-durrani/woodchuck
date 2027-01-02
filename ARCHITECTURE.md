# Architecture

Woodchuck is a furniture planner you talk to. You and Claude edit the same
design, and the app turns it into a 3D view, plan views, a cut list and
checks you can trust before you cut timber. Each heading here is a decision
that's settled, with the reason for it.

## The shape

```
packages/core     the model, in pure TypeScript: types, expressions,
                  sizes worked out, checks, cut list, joints, species,
                  finishes and plan views
packages/server   Node on 127.0.0.1:8905: the API and WebSocket, the
                  Claude turn loop and its tools, the store and version
                  history, pictures, the AI blend and the MCP server
packages/web      React and three.js: the 3D view, the chat and the panels
data/             designs, chats, pictures and history, and approved parts
                  that aren't in library/parts, which git ignores
library/parts     real parts someone published, shared in the repo once
                  their pull request merges
```

The web app and Claude change a design through the same operations in
core. The server keeps one design open at a time and sends every change to
each open window.

## Claude changes a design only through tools

Claude can't write code or pick from furniture templates. It edits with a
fixed set of woodworking tools, such as adding a panel, a joint or an
array, and each one checks its input and does its own arithmetic. One more
tool takes a list of those same edits and makes them in order. A piece
of furniture is anything those tools can express, so there's no catalogue
of shapes to outgrow.

When the tools can't express something, Claude stops and says so. It writes
up the tool it needs as a spec, and the woodworker sends that to Claude
Code as an issue. The spec's example comes from the design, so the issue
leaves it out unless the woodworker ticks a box for it. The app checks
those issues and tells the design once the tool is built.

## A part you approve stays here until you publish it

The app never writes into its own checkout, because a `git pull` can trip
over a file nobody committed. An approved part is kept in the data folder,
where every design can use it. That's a settled state, and nothing goes to
GitHub.

Publishing is a separate choice, because a public pull request can't be
fully taken back. It takes the chat's publish button, the parts library's
button or `woodchuck_part` with `share`. A plain yes never does it. The part's
saved file records that you asked, and only a part with that mark can reach
the code that opens a pull request.

The pull request adds the part's file to `library/parts` with auto-merge
on. Once that merges and Woodchuck is updated, the copy in the data folder
is dropped. If GitHub can't be reached, the part still works and the pull
request waits for a retry. A pull request closed without merging leaves the
part marked closed, with a button to open a new one and another to remove
the part. A part you've only kept can be removed too, and designs that use
it keep their own copy of its specs. The repository comes from `WOODCHUCK_REPO`, and the app refuses
any value that isn't owner/name. There's no default. With none named, GitHub
stays off, since an issue or a pull request on someone else's repository
would publish details of your design there.

## Your workshop is a setting, and the prompt caches around it

The tools you have, your usual finishes, the language Claude writes in and
the country it searches for parts in are app-wide settings. They're kept in
`workshop.json` in the data folder, never in a design, and Your workshop in
the design menu changes them. Claude reads them as the last block of its
standing instructions. The same settings always give the same text, so the
prompt cache holds until you change them. The country goes to the web
search, and `WOODCHUCK_SEARCH_COUNTRY` sets it over the workshop's own.

## A design stores intent, and every size is worked out

The design file holds parameters, materials, parts, joints, arrays,
hardware, rules, finishes, colour variations and the plan. A part's
position is an expression or another part's face, such as a shelf that runs from one side's inner
face to the other's. Every number on the cut list comes from working those
out, so changing one size moves everything that depends on it.

Joints change cut sizes where they should. A dado lengthens the shelf it
holds, and the cut list says by how much and why. Every length is in
millimetres, and field names say so.

## An array repeats its parts, and a joint can pick one copy

An array repeats parts along an axis at a pitch, such as evenly spaced
shelves. The original is item one, and its copies are `shelf#2`, `shelf#3`
and so on. A joint on the original repeats on every copy, so every shelf gets
the dados the first one has.

A joint can also name one item as its host or guest, such as `shelf#2`, or
`shelf#1` for the original alone. It then joins those two parts once and
never repeats. A drawer divider housed into the underside of the second
shelf is a dado with host `shelf#2` and the divider as guest. The array's own
joints still repeat on that copy, so `shelf#2` keeps its dados into the
sides and gains the divider's. A joint on one item only ever adds to what
the array repeats. At the other end, an array's original means item one
alone too.

The joint follows the copy's number. A new pitch moves `shelf#2`, and the
divider's housing goes with it. A count that rises leaves the joint where
it was. A count that drops under its number, or a deleted array, leaves the
joint with nothing to join. The joint stays in the design, and the checks
name it as an error until it's deleted or added again on a copy that's
there. Deleting a part takes every joint on it or its copies with it.

The machining lands on that copy alone, in the checks, the see-through view
and every picture. Copies that come out the same share a cut list row. A
copy a joint sets apart gets a row of its own, named for it, such as
"Shelf (shelf#2)", and its own sheet in the workshop drawings. Its notes
keep the copy's number, so a tenon into `shelf#2` says so.

Joints aren't edited by hand yet, so Claude makes a joint on one copy. Pick
the copy, and the Edit tab lists its joints with the rest of its machining.

## A drawer goes together the way a woodworker builds one

A housing lengthens its guest into one host, so a panel held on several
sides gets a joint for each part round it. A drawer bottom in grooves in
its sides and front grows by the groove's depth into all three. Its back
can stop on top of it instead. The bottom then slides in from behind,
along grooves that run out of the sides' back ends.

A housing takes the guest's edge or end. A joint that would sink its broad
face into the host is an error, since a sheet can't get thicker.

An end that meets two hosts goes in as far as its deepest joint, once. Two
joints that cut the same housing for the same part are an error.

A groove is as wide as its panel plus any fit, or as wide as the cutter
you name. A panel thicker than the cutter's groove is an error, since it
won't go in, and one more than 1 mm thinner is a warning, since it
rattles. A groove can go half the host's thickness deep. A strip under
6 mm beside it is a warning, and a groove run out of the host's edge has
no strip, since it's cut the way a rabbet is.

A rabbet is open on one side, and it can go two thirds of the host's
thickness deep. One with wood on both sides is a warning, since it's a
dado or a groove. A dado and rabbet puts a tongue on the guest's end that
hooks into a dado near the host's end, so a drawer front holds when it's
pulled. The tongue sits on the face away from that end, which leaves the
most short grain beyond the dado, and under 6 mm of it is a warning.

## A part is the blank you cut, and cuts shape it

Every part is a box, and the box is the blank you cut it from. Cuts then
shape the blank on its broad face. An edge cut takes wood off one edge
along a straight line, which makes a slope, a taper or a corner cut off. A
cutout takes a rectangle, a rounded rectangle or a circle right through the
part. Inside the outline it's a hole, and where it reaches the outline it's
a notch, such as a toe kick. A cutout with a depth is a
[recess](#a-recess-stops-part-way-through), such as a hinge cup.

Positions, stock checks and the cutting layout all keep using the box. A
face such as `side.top` is the blank's face, which on a sloped top is its
highest point. A cut's points are bounds like a part's own, so a slope can
run from the back's top to the front's and follow both when they move. A
cut may use its own part's faces too.

The shape is worked out once every part's place and size is known, and
nothing that sets a size or a position reads it back. That keeps a cut from starting a loop.
Joints, the checks and a design's rules read it. A part with no cuts gets
no shape worked out, and a test holds every example to the same output
byte for byte.

Edge cuts go first, then cutouts, then [bevels](#a-bevel-slopes-through-the-thickness),
then recesses. An array copy shares its original's shape. A housing joint goes into its host only along the stretches of the
end that no cut has touched. A cut that misses the wood is a warning, and
one that splits a part in two is an error.

You make and change cuts by hand in the Shape section of a panel's Edit
tab. Each Add button starts a cut the part can take, such as a slope down
to two thirds of its height, so there's something to see at once. A cut's
fields read like a part's own sizes, as a number, a sum or a face. While
you type, the window works the change out and draws it on the model as a
ghost, with the cut's new words or the reason it's refused. Leaving the
field makes it through the same operations as Claude's, as one undo step.

A circle becomes a polygon with its corners on the true curve, never more
than 0.005 mm inside it. That leaves a shade more wood than the real part
has, so a check errs towards finding an overlap. Straight edges are exact.
The cut list gives a hole the size you set, and it groups parts only when
their shapes match to 0.1 mm. A mirror image keeps a row of its own.

Every picture draws the shape. The 3D view, the plan views and the
server's pictures carry the outline through the part's thickness and leave
its holes open. Each wall of that solid counts as the face its edge counts
as, so a sloped top takes the top's finish and a click on it picks the top.
A hole's walls count as the faces they look towards. A part with no cuts is
still drawn as its box, and a test holds every example's views, drawings and
PDF to the same bytes.

The workshop drawings draw the shape you cut, tongues and all, with its
holes. A part's sheet sizes each slope's angle and the wood left at each
end, and places and sizes each hole. Its notes give a slope's two ends and a
hole's centre or corners, along from an end and across from the face edge.
A part turned over for its machining turns its shape over too. The cutting layout still places
the blanks, and draws each part's outline inside its own.

## A bevel slopes through the thickness

A bevel cuts the corner off between an edge and a broad face, such as the
slope behind a drawer front's top edge that your fingers pull on. It names
the edge it runs along and the face it comes off. Two sizes set it, how far
it goes across the thickness and how far it reaches over the face. A
12 × 12 bevel off the back of an 18 mm front leaves 6 mm square at the
front, at 45°.

It's the one cut that doesn't go square through the part, so the outline
can't show it. The blank, the outline, the cut size and every face stay as
they were, and the bevel sits beside the outline as its own data. The 3D
view, the plan views and the drawings all draw the sloped face it leaves.
That face counts as the edge's, so a bevelled top takes the top's finish.

A bevel runs the whole length of its edge and always leaves at least 1 mm
of that edge square. Two on one face mitre where they meet at a corner.
Woodchuck refuses the ones it can't work out and says why:

- two bevels that meet across the face, or that come from opposite faces
  and leave under 1 mm between them
- a bevel on an edge a slope has replaced
- a bevel on an edge that goes into a housing.

A bevel on an edge with a corner cut off gets a warning, since it runs
straight along the blank's edge and doesn't turn to follow the cut.

Joints are placed as if the bevel weren't there. One that takes wood from
where two parts meet, from a joint's own cuts or from round a fastener is a
warning that names the joint, and one that takes all the wood there is an
error. The checks know an overlap or a resting place that lies wholly in
the wood a bevel took. Anything else is checked as if the bevel weren't
cut, which can only find an overlap too readily. `gap_x`, `gap_y` and
`gap_z` measure that way too, so a gap beside a bevel reads smaller than it
is.

A part's sheet shows where the bevel starts on the face and its true slope
in the end view. Under the views it draws the edge again, full size where
there's room, with both sizes, the angle and the square edge that's left. A
bevelled edge gives up being the face edge when the one opposite is whole.
Bevelled and plain parts keep rows of their own on the cut list.

## A recess stops part way through

A recess is a cutout with a depth and a side. The side is the broad face
it's cut from, and the depth is how far in from there its flat floor is.
It can be a circle or a rectangle, with round corners if you want them. Two
35 mm cups, 13 mm deep in the back of an 18 mm door, leave 5 mm of wood
behind each hinge and a whole front. Leave the depth and the side out and
the cutout goes right through.

The far face stays whole, so the outline can't show a recess, as it can't
show a bevel. The blank, the outline, the cut size and the cutting
layout stay as they were, and the recess sits beside the outline as its own
data. The 3D view and the pictures show it only from the face it's cut
from. Its floor counts as that face, and its walls count as the faces they
look towards.

A recess sits wholly inside its face. Woodchuck refuses the ones it can't
work out and says why:

- one as deep as the part, which should be a cutout right through
- one that runs out through an edge
- one that runs into a cut that goes right through, or into a bevel or
  another recess on its own face
- one that breaks into a bevel or a recess cut from the face behind it.

Under 3 mm of wood at its floor or beside its wall is a warning, and so is
one that misses the wood. Joints are placed as if the recess weren't there,
and one that takes wood a joint needs is reported the way a bevel is.

Hardware can sit in a recess. A library's cup is a square box, so in a
round recess it fits when the square around the circle holds it. Hardware
that goes past the floor or over the side is still an overlap. A part let
into a recess is still an overlap too, since a fit between two parts is a
joint's work.

A part's sheet looks down on the face with the most machining, recesses
included. It draws a recess grey on that face and dashed in the other
views. The sheet always carries its notes, which give the size, the depth,
the face and the centre. The centre runs along from an end and across from
the face edge, like a hole's. Parts share a row on the cut list only when
their recesses match in face, depth and place.

## A part's sheet names its sides as they sit in the piece

A part's sheet names each side by where it sits in the piece. Its three
views are labelled with the face, edge and end they show, such as the
bottom face and the front edge. A part turned over for its machining
shows its edges the other way up, and its sheet names them as they are.
The cut list names a cut's side the same way, so a mortise in the end of
a rail is in its end.

Every part is marked out from a face side and a face edge, the way a
woodworker marks the two faces every size is measured from. They come
from the part's front, the side facing someone standing in front of the
piece. A part whose front is a broad face has that as its face side, and
its top edge, or its left edge when it stands upright, as its face edge.
A part whose front is an edge has that as its face edge, and its top
face, or its outside face when it stands upright, as its face side. A
face edge is straight, so an edge a slope cuts gives way to the one
opposite. The sheet names both beside the material, and the views that
show them say so. Every place on the sheet is along from the end it
names, across from the face edge and through from the face side. Two
matching parts drawn opposite ways round then read the same numbers. A
Domino's fence height is the one exception, since the fence sits on the
nearer face, as
[a Domino mortise is set out by its centre](#a-domino-mortise-is-set-out-by-its-centre)
says.

## A spot too small to read is drawn again larger

A part's sheet draws the whole part at one scale. On a long, narrow part
that scale can leave a few millimetres of paper for a size whose number
needs more. A number too wide for its gap is lifted clear of its
neighbours, but two lifted in a row would print over each other. When
the first or last gap in a row is narrow, its number goes just past the
end of the row instead.

Narrow gaps side by side anywhere else make a crowded spot, and so do
three or more in a row anywhere, since their ticks crowd even with the
numbers moved clear. The sheet circles each one on the face view with a
letter, and draws it again under the views as a detail, such as "Detail
A, 1:2". A detail has every size of its spot, measured from the same
edges as the sheet, and break lines where it cuts the part off. Spots
drawn the same share a detail, which says how many places it covers. The
main view then keeps the overall sizes and where each spot starts.

A detail takes the largest standard scale at which its numbers read and
the row of details fits. The main view can go one scale smaller to make
room. Every Domino mortise gets a detail too, crowded or not, so its
machine setup is on the sheet. A sheet with neither is drawn whole.

A carcass panel can have Dominos along every edge, which leaves no room
for a detail of each. Its sheet then gives every place as a running size,
its own distance from the left end or from the face edge, with a leader to
it. A crowded part with a cutout, a slope or a recess gets the same. You
hook a tape on once and mark them all off, and numbers close
together spread apart on their leaders, never over each other.

Under each detail's label, a short line says what's cut there, such as a
housing's width and depth. A Domino's detail has a line for each setting
instead, which
[a Domino mortise is set out by its centre](#a-domino-mortise-is-set-out-by-its-centre)
covers. A V marks the face edge on the face view and on each
detail, the way it's marked on the wood.

A face view is what you see when you look at that face, never a mirror
image of it. The part's length always runs to the right, so its width
runs up or down the page, whichever keeps the view true. That can put the
face edge at the top or the bottom, and the V says which.

## The notes are there when asked

Each part sheet can end with numbered notes, one line per cut, with
balloons tying each cut on the face view to its note. They're left off
unless asked, which leaves their room to the details. A cut's width and
depth print on its sheet either way, since nobody can cut a groove without
them. The With notes tick
in the Print window asks for them, and so does `notes` on the PDF's address
or on the drawings tool another chat calls. The part sheets another chat
reads in words always have their notes.

## Claude makes no files

Nothing Claude is given can make a file. Asked to print, it opens the Print
window with the right sheets ticked, and the app makes the PDF from the
design. Its web tools are called directly, never from code it runs. Called
from code, they bring a computer on Anthropic's side, and Claude once made
a PDF there and said it was attached, where nobody could open it. The cost
is that web results arrive whole, with no code to trim them.

## Printing is one window

Every way to print opens the same window, which ticks the cutting plan, the
part drawings, the lists and the assembly sheets. It makes one PDF of what's ticked, numbered as
printed. The cut, drilling and Domino lists drop their Sheet column when
the part sheets aren't in it. The PDF's address and the drawings tool take
the same choice as `only`.

Domino mortises for one joint, cut at one setting, share a number and a
note, such as "3 × Domino mortise", with every centre line in it. The
notes go under the views or beside them, whichever leaves the views
larger. They go on a sheet of their own only when that makes the views far
bigger, since turning a page at the bench costs something too. Those
sheets follow the last part's drawing, which keeps a part's sheet number
the same on either paper, with the notes or without. Writing on
a sheet is about 3 mm high or more, to read at arm's length.

## Blender gets the piece, and builds the room

A render that looks like a photo needs real materials and a room, and
Blender already does both. Woodchuck hands over the piece as a GLB file
and stops there, so it has no path tracer of its own. GLB is one file with
its units fixed, and Blender reads it with nothing added.

The file shows what the 3D view shows, from the same triangles and the same
plan for what opens. Faces, cut edges and end grain get separate materials,
because a photo of a board can't also be a photo of its plies. Each one is
laid out in metres along the grain. The wood the Finished look draws is
worked out on the graphics chip as it's shown, and a file can't carry that,
so each material is the finish's flat colour for a real photo to go on.

A piece lined up with a room photo brings the photo's camera, and never the
photo. The line-up is about how one browser shows the piece, so it stays
there and out of the design. The window sends the camera with its own
download. For another chat, the server asks the open windows, as it does
for a screenshot. It checks every field, and refuses a camera for another
design or a photo the design doesn't have now.

## A Domino mortise is set out by its centre

A Domino joiner lines up on a pencil mark at the centre of its mortise,
and its fence height is the distance from the face to the cutter's centre.
A part's sheet places each Domino mortise the same way, by its centre, on
its chains. Every Domino mortise gets a detail, and the lines under it
say how to set the joiner up, one setting a line in Festool's words. They
give the tenon, such as 5 × 30, then the depth stop and the width dial,
then the face the fence sits on and the height to dial in. The width dial
is tight, as wide as the tenon, or middle or widest, 6 or 10 mm wider. The
fence goes on the nearer face across the cutter, since it only reaches so
far, or the face side or face edge when they're as near. Where the
mortise runs across the part, the lines also give its pencil centre line.
A sheet with no room for its details keeps its notes, which say the same.
A Domino settings sheet lists every group of mortises set up the same
way, with the part, how many, the settings and the centre lines, to keep
beside the machine.

The loose and tight mortises of a joint differ in length but share a
centre, so the two pieces read the same numbers. The cut list gives a
Domino mortise's centre too, and names its width setting tight, middle or
widest.

Work spread evenly along a part is set out from its middle. When every
place along the part has a twin the same distance from the other end, and
some sit in its middle half, the sheet gives the end to the middle and
marks it across the face view. The chain runs through the middle when
both halves of the gap it splits read. The middle's row is left out when
it would make the sheet smaller. Work only at the ends is set out from
the ends.

## Screws and dowels go in last

Screws and dowels are placed once every other cut is known, so the order
joints were added in never matters. Each hole's centre is worked out once
and kept with the cut. The cut list, the drilling list, the drawings and
the 3D view all read that one place. Copies in an array share a layout, so
they still share a row on the cut list. A layout that clears the cuts in
every copy is used for them all.

Where two broad faces meet, fasteners go in two rows near the long edges of
the patch they share. They sit 30 mm in, or a quarter of the patch's size
when it's under 120 mm. One goes in the middle, two go at the ends of the
middle line, and four go at the corners. An odd one out goes in the upper
row. A patch too narrow for two rows gets a single line. A joint into an
edge or an end keeps an even line, and a fastener there slides along it
only when something is in the way.

A hole keeps 6 mm of wood from any housing or cutout in either part, and
4 mm from another joint's screw or dowel. A screw's head keeps its middle
15 mm from any part standing on the face it's driven from, such as a
drawer's bottom. A row moves together, by the least that clears, so the
layout stays square. Where nothing clears, the holes go in the best place
there is and the checks name them.

A hole that comes out through the far face is an error, and so is one that
runs into a cut or another joint's screw. The warnings cover less than 3 mm
left at the far face, less than 6 mm of wood beside a cut, too little wood
at an edge and no room for a head. Lengths left to the library stop 3 mm
short of the far face. Pocket screws follow their jig, so they're never
moved. One that runs into another joint's cut, screw or dowel, or passes
less than 3 mm from it, gets a warning. It's never an error, since the jig
sets the real angle and the path here is an estimate.

## Claude cuts a part with its own tools

Claude slopes, tapers or chamfers an edge with `set_edge_cut`. It cuts a
hole, a slot, a notch or a recess with `set_cutout`, and a bevel along an edge with
`set_edge_bevel`. It takes any of them off with `delete_cut`. Each one checks its input through the same operations as
any other edit, so a list of edits or a suggested change can carry cuts
too. Claude's instructions say that a face still means the blank, that
joints sit on uncut wood, and that a slope is a cut. Stepped boxes and
stand-ins never make one.

An edit's result gives each shaped part's cuts in workshop words, such as
a slope's two ends and its angle. A pin the woodworker puts on a cut edge
or a hole's wall, on a bevel's slope or in a recess names that cut. An
arched edge still needs a tool Claude asks for.

## The checks see the wood a cut leaves

A part with cuts is checked as its true solid, which is its outline and
holes carried through its thickness, with each housing's tongue on it.
Overlaps, hardware and what holds a part up all use that solid. An overlap
there gives the deepest the two run into each other along each axis. Every
other part is still its box, and a test holds the checks on a design with
no cuts to the same report byte for byte.

A joint is found where two blanks meet, then placed on the wood the cuts
leave. A joint with no wood left where its parts meet is refused, and the
error names the cut. Screws, dowels and pocket screws spread over the wood
that's left. A housing runs out through an edge cut the way it runs out of
the blank's own edge. A cutout across a housing is a warning, since the
guest's end shows there. Some joints need all their wood, so a cut there is
an error. That's a cut into a mortise or under its tenon, inside a half lap
or box joint, or where a part passes through a slot. A slot's walls are
measured to the outline.

Wood a cut leaves narrower than 6 mm is a warning, or under half the part's
thickness when that's more. It covers a strip between an edge cut and the
far edge, and the wood between a cutout and the outline or another cutout.
A slope run out to a point is its shape, so it isn't counted.

## A housing can stop short of an edge

A dado, groove or rabbet runs along the whole of the guest's end, and so
does the dado of a dado and rabbet. Where the guest is flush with an edge
of the host, the housing shows on that edge. A stop says how far short of an edge the housing ends, such as
`{"front": "10"}`, so its end doesn't show there. It can stop at one or
both of the two edges it runs between. Each stop is an expression, like
any size.

The guest keeps its place and its size, and its corner is notched where
the housing stops. A dado and rabbet notches only its tongue. That's the usual way to make a stopped dado, and it
keeps a shelf's front flush with the side's. The notch runs the stop's
length along the end and the housing's depth into it. A guest set back
past the stop needs no notch, and the housing ends where the guest does.

The housing's machining runs only to the stop. The cut list says how far
short of each edge it ends, such as "stopped 10 mm from the front". Each
notch is machining on the guest, sized and placed like a cut's notch. The
see-through view and the workshop drawings draw both, and the host's sheet
sizes the stop in its chain. A guest with cuts leaves its notches out of
its tongue as well. A stop of 0 is no stop, and a design with no stops
derives, checks and draws to the same bytes.

A stop that leaves no housing is an error, and the housing runs whole
until it's fixed. A stop that leaves less than half the housing is a
warning, since the guest has little holding it. One that leaves under 6 mm
of wood before the edge is a warning too, since that wood can break out
when you square the end. Only the two edges the housing runs between can
take a stop, and a stop on any other edge is an error.

Claude adds a stop with `add_joint`. Its instructions say to use one when
the woodworker asks for a stopped housing or says that edge will be seen.
A joint's card in the Edit tab shows its stop, and the worked example of
each joint that can stop has a Stopped switch.

## A rule can measure to the shape

A face such as `side.top` reads the blank, so a rule that reads a face a
cut has taken wood from gets a warning. `gap_x(a, b)`, `gap_y(a, b)` and
`gap_z(a, b)` measure to the shape you see. Each looks along its axis
wherever the two parts line up across it, and gives the smallest clear
space between them. Where they overlap it's minus the deepest overlap. For
two boxes it's the larger start less the smaller end, so it works on parts
with no cuts too. A tongue hidden in a housing doesn't count.

Two parts that don't line up across the axis have no gap to measure, and
the rule can't be worked out. Only a rule can use these, since every shape
is worked out after every size. A drawer side that slopes down under a rail
shows why. `rail.bottom - side.top` reads the side's tallest point and
fails, while `gap_y(rail, side)` reads the slope under the rail and passes.

## A requirement is a rule in every direction it limits

Claude's instructions ask for a rule for each requirement you state, and
one for each direction it limits. A 12-inch LP needs room across a drawer
and room to stand up in it, so an LP drawer gets two rules. A shelf's load
limits both its span and its thickness.

An overall size means the whole piece, with the back, feet, top and any
overhang in it. `overall.width`, `overall.height` and `overall.depth` read
the box around every part, and `overall.top` and the other faces read its
edges. Stand-in boxes count, and props and hardware don't. Claude holds a
size you give with a rule such as `overall.depth == 300`, then fits the
parts inside it. A back put on behind 300 mm sides fails that rule. Its
working names the part at each end, such as the back and a side, so the
part that sticks out is plain to see.

The whole piece is worked out after every size, the same as a shape. Only
a rule or a plan's key size can read it, and no part can be called
`overall`. Its height runs from its lowest part to its highest. Hardware
isn't in the box, so a piece on bought legs has its height from the floor
in `overall.top`.

## Fixings are counted from the joints

`packages/core/src/fixings.ts` counts the screws and dowels the design's own
joints place. The printed hardware list, the Make tab, the spreadsheet and
the chat all read it, so their counts can't differ. The holes a slide or a
hinge needs are its maker's. The list points to the maker's sheet for those
and never guesses a number.

## Hardware is what you buy, and a runner is timber

The hardware list is a shopping list. Each item on it names a part from the
library or carries the maker's figures, such as a slide's length.
`set_hardware` refuses anything with neither, so a placeholder such as wax
glides can't reach the list. A design that already holds one gets a
warning that says what to do.

Slides can be listed in pairs, as single runners, or as an item for each
side, and the design doesn't have to say which. The app finds the drawers
the way Open does and adds up the slides that carry them. A drawer takes two
runners, or one when its slide mounts in the centre. The hardware list then
says what each row comes to, such as "3 pairs (6 runners), for 3 drawers".
A quantity that suits neither pairs nor single runners is a warning. It's
never an error, since an unusual piece can have its reasons. If the app
can't tell which drawers a slide carries, it says nothing, because a false
warning teaches you to skip the real ones.

A drawer with no slides runs on wooden runners. A runner is an ordinary
part tagged `runner`, such as a strip fixed to the carcass side or a shelf.
It's on the cut list with its size like any part, and the cut list says to
wax it. A drawer rides a runner when it rests on the runner's top with no
joint, or when a groove in the drawer holds the runner. The parts its
joints hold together make up the drawer.

A drawer slides front to back, so the checks hold it to running clearance
across that. Every part beside it, over it or under it needs 0.5 mm of
clear space from it, apart from the runners it rides. Touching is an error,
and less than 0.5 mm is a warning, since timber swells. A groove needs a
fit of 0.5 mm or more. A drawer joined to its runner can't open, so that's
an error too. With no part tagged `runner`, none of these checks run.

## A Domino is a joint, and its tenons are bought

A Festool Domino is a joiner that cuts an oblong mortise, and a bought
beech tenon is glued into a matching mortise in each part. Festool's
[Domino manual](https://www.festool.com/-/media/tts/fcp/festool/knowledge/downloads-page/download-brochures/manual_domino/versions/festool-domino-manual-april-2016-au-imp-en.pdf)
gives its sizes and settings. In Woodchuck it's the joint type `domino`, a
fastener like dowels, since it changes no part's size. Claude adds one with
`add_joint`. Its instructions say to use it only when your workshop lists a
Domino joiner, and dowels when it doesn't.

The joint takes the DF 500's tenons, which are 4 × 20, 5 × 30, 6 × 40,
8 × 40, 8 × 50 and 10 × 50 mm, thickness by length. Each size is a part in
the library, with Festool's pages as its sources, and a test holds the
joint's sizes to those files. Left out, the size is the thickest up to a
third of the stock that leaves 5 mm of wood round each mortise. One Domino
goes in for about every 100 mm of the joint, spread evenly along it and
centred on the guest's thickness.

The host's mortise goes half the tenon's length deep, or less to leave 5 mm
of the host behind it. The guest's takes the rest of the tenon, at the next
depth the DF 500 stops at. Those are 12, 15, 20, 25 and 28 mm, and only the
first three with the 5 mm cutter. The 4 mm cutter cuts 10 mm.

One piece of each joint is loose. Every mortise in it is cut on the
joiner's wider setting, longer along the joint by the fit, so you can line
the parts up at glue-up. Every mortise in the other piece is as wide as the
tenon, which locates the joint. The loose piece is the host unless the
joint's `loose` says the guest. The fit is 6 mm, the DF 500's middle
setting, however many Dominos there are. A joint can give 10 for the
widest setting, or 0 to cut both pieces tight.

Each mortise is machining of its own, so the cut list places every one and
the workshop drawings dimension it. Each part's sheet gives its setup in a
detail, and the Domino settings sheet lists them all. The see-through view draws each mortise
in red and each tenon as a block. The tenons go on the hardware list as
their library parts, counted from the joints, so an array's copies add
theirs. They never go in the design's own hardware, which keeps the count
right when a joint changes.

The checks hold a Domino to what the DF 500 can cut and to the wood round
it. A size Festool doesn't make is an error, and so is a fit that isn't one
of the machine's settings or a guest mortise deeper than it reaches. A
mortise that comes out of a part is an error too. The same goes for one
that runs into the next, into another joint's machining or into a cut.
Under 5 mm of wood behind a mortise, beside it or between two is a warning,
and so is a depth the machine has no stop for. A Domino more than half the
stock's thickness is a warning as well, since about a third is usual. Each
check measures a mortise at the length it's cut, play and all.

## Your own wood is cut first

A design can list the boards and sheets the woodworker already has, by
material, with each size's length, width and count. The cutting layout
places parts on those first and buys only the rest, so the buy list is
the shortfall. When that would leave a part that no stock you can buy is
big enough for, the plan gives those parts your own stock first. A piece of
your own is used as it is, with no trim, since
you cut its edges yourself.

Parts too big for any stock can't be counted in sheets or lengths, and the
buy list still names their material. It says how many parts that is and the
least size that would hold them, so nobody comes home without the timber.

A part narrower than a board is ripped from it. Your own boards, and solid
timber bought at the widths a material says the yard sells, pack the way
a sheet does: crosscut to length, then ripped, so two narrow parts can
share one board. A material that names no widths buys each part at its
own width, as before.

Every board and sheet gets a letter, your own first. The cut list names
each row's boards by letter, and the cutting plan draws them on one page
when that leaves every sheet part's name and size readable inside it.
A plan that needs it takes more pages and draws the sheets larger, each
material at its own scale and in true proportion.

A panel saw or a track saw cuts right across the piece in front of it, so
the plan gives its cuts in an order where every one can. `sawSteps` works
back from where the parts sit. It makes every cut that runs clear one way,
then every cut the other way in each piece that leaves, until each part is
free. Sheets try rips first and boards try crosscuts first, and the fewest
cuts win. The plan numbers each step on the drawing and gives the sizes to
set the saw to, and the plan in words says the same. A number with no room
on its cut sits beside it with a leader, and a step that still has none
names the parts it runs beside. Offcuts worth keeping stay whole where they
can. If no order is ever found, the plan says to stop and plan that board
yourself, since a wrong order cuts through a part.

Claude, the window and another chat over
MCP all set the stock through one operation, `set_stock`, which replaces
the whole list for a material, so the same list sent twice changes
nothing.

## Checks run after every change

Overlaps, parts nothing holds up, joints out of proportion, parts too big
for your stock and your own rules are all checked each time the design
changes. Claude runs the same checks before it says it's done.

A design is ready to cut only when nothing is in error and no blocking
warning is left. `BLOCKING_WARNINGS` in `packages/core/src/checks.ts` lists
those by code, each with its reason in plain words. A stand-in part is one,
and so is a part that fits no sheet or board, yours included. The third is
a drawer slide that doesn't suit its drawer or cabinet. Any other warning is
yours to read and accept, such as a wide top that needs a glue-up. Check
then says it's ready with warnings to read.

A bought slide is held to the maker's own figures when its spec gives them.
A plain `drawer_length_mm` or `box_length_mm` is the length the box is made
to, so a box more than 3 mm off it either way is flagged. A least or a most
is held to one way only, and so is a least cabinet depth. Any other name
with drawer in it, such as the depth of a bottom's recess, is left alone.

Without the maker's figures, the slide's length is held to the drawer box
and the cabinet side it joins. A slide shorter than its box is normal. It
can be 15 mm longer than the box, since some undermount runners are named
longer than the drawer they take. When a length or a side isn't known, the check says nothing, because a false
alarm would hold back a good design.

The status pill and Check stay off green while Claude is working or waiting
for an answer, since either can change the design. Check also says what the
checks leave to you. They don't work out strength or load, and they don't
cover the makers' fitting instructions. Claude's tools and the words another
chat reads over MCP follow the same rule and give the same reasons.

The same problem found twice shows once. Two different problems with the
same parts both show, so a warning never hides an error.

## A plan's sizes come from the model

For a new piece, Claude builds a draft first and then pins a plan beside
it for you to approve. The plan lists the parts, the joints, the
assumptions and a few key sizes. Each key size is an expression on the
model, such as the clear gap between two shelves, with the size Claude
means. The app works out every one before it pins the plan.

A size more than 0.5 mm from what the model gives refuses the whole plan,
and so does one that can't be worked out. Claude can set a wider tolerance
for a size. The refusal lists each size with its expression, what Claude
expected and what the model gives. Claude then fixes the number, its label
or the model, and submits the plan again. The card gives each size as the
model has it.

## Every change undoes in one step

A change set is one undo, whether you made it with a slider or Claude made
it with forty tool calls. An edit you make while Claude works is a change
set of its own. Claude's work before it and after it are two more, so Undo
takes them back one at a time. Each change set is also a commit in a git
history of the designs on this computer, so the History tab can show what changed
and restore any version. The chat's history only grows, which keeps
Claude's earlier reasoning valid. A new version of Claude's instructions
or tools, or a change to your workshop, still leaves an open chat working.
The API drops the earlier reasoning that doesn't match, and Claude
carries on without it.

## The app says when a change makes things worse

The count of errors can stay the same while a fault gets bigger. After a
change by hand, a note over the model says what it broke, made worse,
changed and fixed. The same goes for an undo, a redo and a change from
another chat. Claude's own changes make no note, since its reply says what
it did. A version Claude goes back to counts as its own work. One you or
another chat goes back to gets the note.

One comparison of the checks before and after serves the note, the replies
to other chats, Claude's tools and the card for a suggested change. It's in
`packages/core/src/compare.ts`. A problem is the same one when it's the same
check on the same parts. A rule is known by its id, and hardware by its own
id too. A problem is worse when the check gives a figure for how far out it
is and that figure grew. These checks give a figure:

| Check | How far out it is |
| --- | --- |
| Two parts overlap, or hardware runs into a part | The shortest way out of the overlap |
| A rule of the design's own | The gap between its two sides, when it's one plain `<`, `<=`, `>` or `>=` |
| A board too wide | The width past the widest board |
| A part too long | The length past the longest stock length |

An overlap of two plain boxes is also worse when it spreads one way and
shrinks in none. The other checks give no figure, and nothing reads one out
of a check's words. Most of them, such as a board too big for its sheet,
write sizes that move with every small edit, and a note each time would be
noise. They stay quiet until the problem comes or goes. A few checks can
find several faults in one place, such as the checks on a joint, and only
the words tell those apart. `KEYED_BY_MESSAGE` in
`packages/core/src/checks.ts` lists them. When the words of one move, the
app says "Changed" with the new words, and doesn't claim it got better or
worse. The same goes for any problem that turns from a warning into an
error, or back. A new check needs a row in
`packages/core/test/compareEvery.test.ts`, which holds what the note says
for each one.

An edit to a rule says nothing about the piece. A rule given other words or
another sum makes no note while it still fails, and a deleted one isn't
called fixed. A fault hidden by a size that couldn't be worked out reads as
"Changed" when the size is put right, since nobody knows if it's new.

Changes within ten seconds of each other are judged as one, from the design
as it was before the first. A value stepped up and straight back says
nothing. The note's Undo and Redo each take one step, the last one. They
show only when the design that leads to has none of the news in the note.
A change after those ten seconds replaces the note, or clears it when it
brings no news. One you put away stays away until something else breaks or
the fault grows. What Claude does in the meantime is never put down to you.
A fault it makes bigger keeps the figure from your change, and one it puts
right leaves the note.

The server keeps the start in memory only, so opening a design clears the
note. The checks run once for each change, and the window, the note and the
replies share the result.

## An edit is for the design you were looking at

Every window shows the one open design, and opening another switches them
all. A request can be slow, so another design may be open by the time it
arrives. Each request from the window therefore names the design that was
on screen when you acted. The server refuses it if a different one is open,
changes nothing and names both. The window shows that under the design's
name, because the field it came from may be gone. The note goes when you
dismiss it or open another design.

This covers everything kept with a design, such as its edits, undo, chat,
named versions, room photo and Claude model. `post` in
`packages/web/src/api.ts` adds the name to every request, so a new control
can't forget it. The name is optional on the server. A script that leaves
it out changes whichever design is open. Settings every design shares, such
as your workshop and the parts library, don't need one.

What you've typed but not saved goes when another design opens. The chat
box is the exception, and keeps your draft.

## You can talk and edit while Claude works

A build can take minutes, so the chat box and the edit controls stay open
while Claude works. A step is one reply from Claude. Claude makes a whole
stage of a build, such as every carcass panel, as one list of edits in one
step. The list runs in order and stops at the first edit that's refused.
The edits before it stay made, and Claude hears which one failed and why.
Each edit's result already lists the problems it made, so Claude runs the
full checks and draws the model once a stage is done. A message you send
waits for Claude's current step to end. It then
goes in beside that step's tool results, in the same message, and Claude
carries on with it in mind. Your edits reach Claude the same way. Nothing
earlier in the chat changes to fit them in, which keeps Claude's earlier
reasoning valid.

Claude's tools run once its whole reply has ended, so a first design can go
minutes with nothing to draw. The chat and the empty 3D view say what Claude
is doing and how long the turn has taken. The server works the words out
from the reply as it streams in, and other chats read the same ones. It
counts a new design's parts as Claude writes them, on top of the ones
already in it, and draws none until they've been checked. The API sends a
long list of edits only once Claude has finished writing it, so the count
moves a list at a time.

A message that arrives after Claude's last step starts a new turn as soon
as the old one ends, and so does one waiting when you press Stop. The app
stays busy across that hand-off, so a restart that waits for it to be free
can't land in the gap. When the old turn ended on a plan or a question,
that message is taken as the reply. The card says so, and Claude is told
it may not answer what was asked. Undo, redo and switching designs wait
until Claude is done, since they'd move the design out from under it.

## A dropped connection is tried again

A build sends Claude dozens of requests, and a connection can drop in the
middle of one. The app sends that request again after a second, and again
after four more, before it gives up. It does the same when the API is
overloaded or has a server error. The chat says it's trying again, and the
words the cut-off reply had streamed leave the chat. A bad key, a rate
limit or a refusal ends the turn straight away.

A turn that an error or Stop ends says so to other apps watching it. The
next turn is told how far the last one got, so it can finish what was left.

If Woodchuck itself stops partway through a step, the saved chat holds a
tool call with no result, and the API refuses a chat like that. The next
message adds an error result for each call left open. It tells Claude that
the step may or may not have taken effect, and to read the design before
doing it again. Woodchuck never runs the step again itself. Everything up
to Claude's last reply stays as it was saved, which keeps Claude's earlier
reasoning valid. A chat waiting on your answer isn't treated as cut short.

## A long chat is summarised, and the whole of it stays searchable

Rereading a long chat on every step slows Claude down. Once a chat passes
a set size, the API summarises the older turns inside a request, and from
then on only the summary and the newer turns are sent. That step pauses
while the summary is written.

The summary keeps what you want and what was decided, with your answers
to Claude's questions and plans and every size you asked for. The design
holds the rest of its numbers, so the summary leaves those out.

Summaries between turns are a setting, and they're off until you turn
them on. Once a turn ends with the chat past a set size, Woodchuck asks
the API to summarise it in the background. The summary stands in for the
messages Claude's last request carried. The next turn sends it in their
place, then Claude's reply and anything said since. No turn waits for it.
A turn that starts while it's being written runs on the whole chat, and
the summary goes in at that turn's next step. None starts while Claude
waits on your answer or a message waits to be read. A summary that fails
is logged and skipped. The next try waits until the chat has grown or an
hour has passed.

With them on, the API's own summary is a fallback for a single long turn,
at a higher size. Once the chat holds a summary from between turns, the
API can't summarise it inside a request. Woodchuck then asks for one in
the background the same way, between two steps, and that stays true for
that chat if you turn the setting off.

Each summary is kept as the API sent it, with its signature. A request for
a summary between turns refuses an older summary that has no signature.
When the chat starts from one, Woodchuck sends the whole saved chat in its
place, with the old summary taken out. It measures the whole chat first
with the API's
[token count](https://platform.claude.com/docs/en/build-with-claude/token-counting),
which is free, and a rough count stands in if that fails. A chat too long
for the model keeps the API's own summaries, and the log says so. If the
API refuses a request over a stored summary, Woodchuck sends it again with
the chat in full. Every later request in that chat goes the same way.

The whole chat stays saved on disk, and Claude searches it with a recall
tool when you refer back to something. Each summary from between turns is
saved beside the chat with the number of messages it stands in for, so
the saved chat only grows. The app never trims the chat itself, since that would break
Claude's earlier reasoning. The API accepts the reasoning in the turns
after a summary it wrote, so those turns keep theirs.

## The prompt cache outlasts a pause

Every request sends Claude its tools, its instructions and the chat. The
API's [prompt cache](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
keeps what it read last time, so it needn't read it all again. A cold
cache makes the next request write the whole chat to it before Claude can
start. Woodchuck is often used by voice, and a pause to measure a board or
to think runs well past the API's usual five minutes. The cache lasts an
hour from the last request that used it, so the request after a pause like
that still reads the chat from the cache. Writing to an hour's cache costs
more, and [CONFIG.md](docs/CONFIG.md) says how much and how to go back to
five minutes.

The request has two cache points, one after the instructions and one at
the end of the chat. Both get the same lifetime, since the API wants a
longer lifetime to come before a shorter one. The app reads the setting
once a turn, like your workshop, so every request in a turn matches the
one before it apart from the chat.

## A cold cache is warmed before you speak

A cold cache makes the next reply write the whole chat before Claude can
start, which takes many seconds on a long chat. The cache goes cold once
its lifetime has passed since the last request, and a restart can bring
new instructions or tools that the old cache doesn't match. Woodchuck warms it in the background
while you're still looking. Opening a design, a window coming into view
and another app calling a Woodchuck tool each ask for a warm-up. The tools
that send Claude a message don't ask, since that message writes the cache
itself.

A warm-up goes only when the open design's chat isn't empty, Claude isn't
working or summarising, and the design's last request is older than the
cache lasts. A restart forgets when that was, so the first ask after one
warms the design whatever the gap. A design gets one at most once a cache
lifetime, even when it fails. It waits two seconds first, so clicking
through designs warms only the one you stop on. A turn that starts
meanwhile stops it, and the restart gate doesn't wait on one, since the
next reply writes the cache itself if a restart cuts one short.

The warm-up is a copy of the next request that asks for no reply. With
`max_tokens` at 0 the API writes the cache, answers nothing and bills no
output, as the
[prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
describe. It isn't streamed, since the API refuses that with a zero size.
The same code builds it as every request in a turn, so the two match in
everything the cache reads: the model, instructions, tools, thinking,
effort and betas, and the chat with its summary and effort messages. Only
its cache point differs. It sits on the last block of the chat as it
stands, with the same lifetime, and a placeholder message follows it where
your next message will go. A cache point isn't part of what the cache
matches, so the next turn reads that entry. A chat at the size where the
API summarises inside a request isn't warmed, since the summary starts a
new cache. Each warm-up's tokens and time go in a file beside the chat,
where turn-stats counts them, and the chat never shows them.
[CONFIG.md](docs/CONFIG.md) says what one costs and how to turn them off.

## Each turn thinks as hard as it needs

Thinking is most of the wait on a turn, and a colour try needs far less of
it than a new build. Each turn picks a level from plain rules about the
message, with no model call. A colour try, a question about the design or
"looks right" to a plan runs at low. A small size change runs at medium. A
new build, a photo, joints, strength and anything the rules don't know get
the configured level. Once Claude reaches for a joint, a plan or a question,
the turn goes back to the configured level until it ends.

The request's own level never changes, since a change there would restart
the cache. A turn sets its level with a message in the chat that carries
only the level, and it adds one only when the level changes. The chat
stays append-only, so Claude's earlier reasoning stays valid.

## It runs on this computer, and your tailnet if you ask

The server listens on 127.0.0.1 and checks the host and origin of every
request, so other websites can't reach it. Other machines reach it only
through your own tailnet, when you list its name. On macOS an optional
launchd agent keeps it running, and elsewhere your own service manager can
run `start.sh`. Woodchuck never updates itself. An open window reloads
itself onto a new version when nothing would be lost.

## Your tailnet meets a lock, and this computer doesn't

Tailscale serve passes requests from your own devices to 127.0.0.1, under
a tailnet name you list. A request there needs Tailscale's identity header
and a signed-in session, and the app serves nothing while Funnel is on.
This computer stays open with no sign-in. The MCP server and your own
scripts have no way to sign in, and anything running here can read the data
folder anyway. The lock follows Crossband and Membro, with a password,
passkeys and a recovery secret.

## The data folder backs itself up

Woodchuck snapshots the whole data folder at every start and then by the
wall clock, the way Crossband and Membro back up theirs. The server's
writes are all synchronous, so a snapshot read in one pass between them
never holds a save half done. Each snapshot is one plain `.tar.gz` that any
`tar` unpacks, written with Node's own compression and no extra package.
Sign-ins stay out of it, so a restore never brings back a session you
ended. [docs/OPERATIONS.md](docs/OPERATIONS.md#backups) has the details.

## Colours are measured or modelled, never guessed

The Linolie Satin Wood Oil colours come from Linolie's photos of each oil
on Douglas fir. Each one splits into a tint that lets the grain through and
a pigment that covers it, and on Douglas fir the two add back up to the
photo. Osmo publishes no photos to sample, so its oils are modelled from
how much white each one has. On any other timber the colour is an estimate,
and a line over the swatches says which half of each chip is the estimate
and which is the photo.

A tint is clear, or leans toward the oil's own colour as its photo shows
it. A tint that leant the other way would cancel the fir's orange in the
photo, then cast blue onto any paler timber. The pigment keeps at least 30%
of the photo's red, green and blue. Within those limits the timber shows
through as far as the photo allows, so the grain does too. A script in
`scripts/` writes each tint and pigment from its photo, and a test fails
when the two disagree. A dark oil on walnut or jarrah can take a faint cool
tint from its pigment. Those timbers are much darker than fir, so less of
their own colour comes through to balance it.

The finished view draws grain from each species' own figures, such as ring
spacing and ply thickness. Nothing is a photo of wood, so there's nothing
to license.

### Fades lay one oil over another

A finish can fade through two to four colours, and bare timber can be one
of them. It's stored as one line of text in the same place as a single
colour, so history, undo and copies needed no change. A fade runs towards
one face of the part, or of the whole piece, so a top and its legs can
share one. Its colours spread evenly, or each has its own start, end,
softness and strength.

The colours go on in order, each as a see-through film over the last. A
film lets through a share of the light from what's under it and adds its
pigment's own colour, using the same tint, cover and pigment as a single
colour. The lower colour and the grain show through an overlap, and
swapping the order changes it. A film at half strength, or halfway out to
bare timber, looks halfway. Where two edges meet, the films together cover
the wood as well as one does, since a pale line between them would look
wrong. The cover figures come from Douglas fir, so an overlap on another timber is an
estimate until you check it on a test piece.

The 3D view works this out at each point in linear light, so the grain runs
on through the change. The plan views, the strip in the Finish tab and the
average colour all come from `layFilms` in `finishes.ts`. The 3D view's
shader copies it, and a change to one has to go in the other. The oil
needed counts each colour by how much of the face it covers and how
strongly, so an overlap counts both.

### Two colours can share the grain

A finish can also put one colour in the grain lines and another between
them. On a real board, the first colour soaks in, the flats are sanded back
and the second goes over them. Each species has a figure for how well its
lines hold a colour, so oak comes out bold and birch ply faint. Those
figures are judged by eye rather than measured, so the app says to try a
sample. Seen from far off, lines finer than a pixel settle into streaks,
which keeps them from shimmering. The plan views draw stripes, wider than
the real lines so they show at that size.

### A finish can cover every exposed surface

A finish can go on every exposed surface at once. Those are the ones you can
see from outside with the doors and drawers shut. Points on each face look
out in a spread of directions, and the face counts when enough of them see
past the other parts. A gap a few millimetres wide counts as shut, so a
drawer's inside stays out. The edges of any part you can see count too,
since a gap would show them bare. Which faces those are is worked out when
the finish goes on, and each is stored as its own face. That way you can take
one off again. A part added later isn't covered until you put the finish on
again, and the Finish tab counts it among the surfaces left off.

A click on the model picks one part everywhere else, but in the Finish tab it
means the whole piece, because that's what most colours are for. The panel
names what the next colour goes on, beside the colours. The part you
clicked is offered beside it, and the tab can pick single parts or faces
instead. One part picked before you open the tab is offered the same way.
Several stay picked, since choosing several is deliberate.

## Colour variations share one piece

A design can hold several sets of colours to compare, up to eight. They're
one design, with one set of parts and sizes. A change of size or shape
shows on them all, and the cut list, checks and joints have only one piece
to read. Each variation keeps just its finishes. The one you're on keeps
them where a design always has, so every tool that colours the piece works
as before and colours that one. Moving to another swaps the two, as one
change you can undo. A design with no variations stores nothing new.

Standing them side by side changes only the picture. The one you're on
stays where it always is, so picking parts and faces, pins and Claude's
pictures work as they do on their own. The others are drawn around it, shut,
and a click anywhere on one moves you to it. The camera moves along with
you, so the row holds still.

Opening the drawers and doors opens the one you're on and leaves the rest in
view. Move to another and the same ones open there, while the last piece
shuts. Exploding and see-through show one piece, so each puts the row away.

The space between pieces is a third of the widest one, within reason, until
you drag the slider in the row's bar. It runs from touching to two metres.
The space is kept in the design's `settings.json`, not in the design, since
it changes only the picture, and there's nothing to undo. Every window and
every picture reads it from there, so they match. Named versions stand the
same distance apart. A copy of the design starts with the usual space.

A name is changed where you read it. Click a variation to move to it, and
click its name again to type a new one, in the row's bar or the Finish tab.

Each colour you pick in the window names the variation it's for. Claude
and other chat apps can name one too. Without a name, a colour goes to the
variation the design is on. A colour still being saved lands where you meant it, even
once you've moved to another.

## Named versions stand beside the piece

A colour variation follows the piece as it changes. A named version is the
piece as it was, and never changes. Each name points at a version the
design's git history already keeps, so nothing is copied. The names sit in
`milestones.json` beside the design. Giving a version a name changes no
design, so it adds no step to undo, and taking the name off leaves the
version in the history. A design holds up to twelve.

They stand in the same row as the colour variations, one kind at a time.
The piece as it is comes last, or takes the place of a named version it's
just the same as, so it never shows twice. It's the only one the cut list,
checks and tools read. The window fetches a version once and works out its
parts itself, with the same code the server uses.

The names belong to this design on this computer. Duplicating or
downloading a design carries its colour variations, but not its named
versions, since the copy starts a history of its own. Backups keep them.

Clicking a version picks it. Open then works on that version, with its own
drawers and doors, and clicking its name again renames it. Clicking the
name of the piece as it is gives that a name.

Picking a version also offers to go back to it. That's one change you can undo,
and it waits for your yes, where picking a colour variation doesn't. Going
back replaces the whole design.

Claude can list the versions, name one and go back to one from the chat,
through the same code as the window. Going back gives the saved design
itself, where rebuilding it from memory could come out slightly different.
Claude does either only when you ask, and your message is the yes. Going
back in the middle of a turn is a change set of its own. Claude's edits
before it are saved first, and its edits after it work on the design that
came back. It can't go back while a question, plan or preview from the same
reply waits for you, since you'd be answering about another design. Claude
can't rename a version or take its name off.

A saved design is worked out in full before it's put back, by the window or
by Claude. One with part of it missing is refused, and the piece stays as it
is.

## A finish shows while you choose it

A finish shows on the model while you choose it, with no button to press,
since choosing a colour is about seeing it. While a slider moves, only the
window's own picture changes. The change is saved when you let go, so a drag
is one undo and one version. A colour or a direction saves as you pick it.
The window works out what to show with the same code the server saves with,
so the two agree. If a save fails, the window says so and the model goes
back.

## One screen, and Claude drives it

The window is one screen, whoever is driving. The chat sits on the left,
the model in the middle, and a side panel on the right with five tabs:
Edit, Finish, Make, Check and History. Your designs, the parts library and
missing tools share one page, opened from the design menu.

Claude works the same controls you would. While it works, the side panel
opens the tab it's in, the control it used lights up, and the camera
frames the parts it changed. Each of Claude's tools names its place on
screen in `packages/web/src/follow.ts`, and a test fails if a tool has
none. Touching anything stops the following for the rest of the turn. A
turn's "show me how" replays its steps slowly without changing the design.
Claude's instructions name the five tabs and what each holds, so it can
tell you where to look.

One layout means one thing to learn, and watching Claude teaches it.
Hands-on editing will add grips to the same model, and Claude will drive
those too.

Only Claude's changes glow, in the theme's glow colour. A change Claude
suggests is drawn on the model itself as a see-through ghost, with each
move dimensioned, until you apply it or turn it down. Everything Claude
waits on sits in one bar over the chat box.

## A phone gets the same screen, rearranged

On a screen narrower than 640 px the same pieces rearrange. The model
fills the screen under a slim header, and the chat and the five tabs share
one sheet that slides up from the bottom. The sheet follows the same tab
and panel state as a wider window. Anything that opens a tab, Claude
included, opens the sheet there.

When following Claude has moved the sheet and played out, the sheet goes
back to the chat, at the start of Claude's last reply. If you touched
anything, or another chat opens a tab, it stays where it is. If you'd put
it down, it goes down again.
A waiting question shows in full on a phone, and a long one scrolls over
its answer buttons.

Between 640 and 1000 px the window keeps the desktop layout, with the
toolbar folded and the chat starting folded. Tests hold every control on a
phone to at least 44 px and every field to at least 16 px, and nothing
blocks pinch zoom.

## Every colour of the window comes from the theme

The window offers five themes, the same as Crossband's and Membro's, and
System, which follows the device's light or dark setting. Each theme is a set of variables in `packages/web/src/themes.css`,
chosen by `data-theme` on the page, and the stylesheet writes no colour of
its own. A test fails if it does. The 3D view and the 2D views read the same
variables, so one choice sets the whole window.

A small script in `index.html` sets the theme before the first paint, so
nothing flashes. The page the server photographs is always Light, since
those pictures are for Claude and shouldn't depend on your taste.

Some colours stay true in every theme. These are the Finished look's timber
and light, your room photo, the AI blend and the workshop drawings.

## The Finished look is lit by real lights in a room

A finish can only be judged in the light it'll live in, so daylight,
evening and workshop are three rooms. Each has a floor, walls and a light
with a real size: a window to the side, a lampshade and a small ceiling
light, or a pair of tubes overhead. `packages/web/src/room.ts` holds the
rooms, with no 3D library in it, so the tests can check them.

A graphics card draws a light as a single point, which gives hard shadows.
While you turn the model, that's what you see, so it stays quick. Once the
view is still, Woodchuck draws the scene 256 times and shows the average.
Each time, the lights sit at another place on the window or the lamp, and
the light off the walls comes from another direction. Shadows go soft with
distance and the inside of a cabinet darkens as it would. Then the view
stops drawing until something changes. Saved pictures and the ones the
server draws settle the same way first, for a few seconds at most, so a
slow computer averages fewer. A device that can't add up fine fractions of
light keeps the quick view.

The brightness is set by the light that falls on the piece, wherever you
look from, so a colour doesn't shift as you turn the model. A long row gets
a window or tubes along its whole length, so every piece in it gets about
the same light and the colours compare fairly. From behind, the room turns
about, so the back is never in the dark.

A wall suits a cabinet and not a piece you walk round, so each design says
where it stands: against a wall, or free in the room. Free, it's in the
middle of a bigger floor. The lights come in pairs, one across the piece
from the other, so front and back get the same light and so do the two
ends. The room holds still as you turn, and a wall between you and the
piece isn't drawn. Nor is a lampshade that would stand in front of it,
though its light stays. Like the space in a row, the choice sits in the
design's `settings.json`, so every window and every picture matches, and
it adds no step to undo.

This was tried beside a path tracer, which follows each ray of light and is
the more exact way. The two looked much alike. The path tracer took over a
minute a picture where this takes about a second, so it suits a saved
picture and not a view you turn. A piece in your room photo keeps a simpler
light, since the photo is already lit.

## Pictures come from the same model

The 3D view, the plan views and the pictures the server draws for other
apps all come from the same design. The server draws a picture by opening
its own page in a headless Chrome and taking a screenshot. Chrome uses the
graphics card if there is one, and draws more slowly without. A photo of your
room sits behind the model at its true size. The optional AI blend may
relight only the piece and its shadow, through a mask, and the rest of the
photo stays as taken.

Another chat can also see what the open window shows. The server asks the
window over its socket, and the window sends its own view back as
pictures, with a line saying what they show. That covers the camera you
left it at, the piece pulled apart and a joint's section. The room photo
goes only when it's asked for.

The pictures Claude looks at are plan views drawn on the server, with no
browser, so they're quick and need no key to test. They come in the plain
look or the finished one. The finished look gives each face the average
colour of its timber with its finish on it, a gradient for a fade
or stripes for two colours in the grain. That's the same arithmetic as
the 3D view's Finished look, without the grain or the lighting, so Claude
can check the colours before it says they're on.

An image model can quietly change drawer counts and proportions, so a blend
is labelled as not to scale, on screen and in the corner of the saved
picture. The page draws the label as it makes the copy to save, since the
page is the one place that holds the finished blend. The true-scale picture
never gets a label.

## The printed order is a safe one or none

`packages/core/src/assembly.ts` works out the order to put a piece together
from the same rules Explode uses, run backwards. Each drawer is its own
build, and a tray goes into its drawer there. The cabinet's fixed parts go
together first, wooden runners among them. Loose shelves go in next, then
every drawer, then the doors. Each has to have a clear way in past all that's
there. When a drawer has none, or the parts lock each other, the sheet says
no safe order was found, since a wrong order is worse than none.

`heldPairs` in `fixings.ts` gives each pair of joined parts one instruction.
Where one slides on the other there's no glue. A solid board moves across its
grain, so the places that fix it hard have to sit within 150 mm of each other.
Parts whose grain matches the board move with it and don't count. When a board
breaks that, its screws get slotted holes and its glue goes to one edge, or to
the middle. A joint that runs past that place is glued only there. One that
misses it stays dry in its groove, and a top gets buttons. If that would leave
a part unheld, it's glued and the step says to check the joint first. Dowels, Dominos and
tenons fix a board even when they're dry, so the glue goes level with them.
Where they span 150 mm or more, the step says to check the joint. A solid
panel in grooves on all four edges takes no glue. Ply is glued throughout.

A build whose parts carry slides
starts by marking them out, while the parts are flat. The slides go on once
the cabinet stands, since a fitted slide could block a part going in.

`packages/core/src/stages.ts` sorts the cutting and drilling by when it's
safe to do. Fixed parts are worked while they're flat. A part that opens or
only rests in the piece waits until the rest is together dry and its opening
has been measured. A recess marked `after_glue` waits for the glue.

A hole for bought hardware is a round recess with a note of what it's for, so
it's drawn, checked and listed like any other cut. Slides are the exception.
Their holes come from the maker's figures in the slide's spec, so moving the
slide moves them.

A drawer slide's place is measured from its model to the edges of the part
it's fixed to, in `packages/core/src/slidePositions.ts`. A slide with no model, or
one that isn't against a part, has no place to give. The sheet then says so
and points to the maker's sheet.

Its screw holes come from two of the maker's figures in its spec. One is the
height of the line of holes, from the slide's underside. The other is how
far back each hole is. The front of the model stands for the maker's zero.
Holes print only where one part of the cabinet carries the slide, and never
on a drawer. That part has to be joined to another and have no cuts. What
touches that part has to reach the slide's own underside and front end. A
figure that's missing or can't be read plainly, or a hole that would miss
the slide or the part, leaves them all to the maker's sheet.

## A piece comes apart the way it goes together

Explode pulls the piece apart in the 3D view, and a slider puts it back.
Solid wood can't rest inside solid wood, so no part ever stops inside
another. Each joint says which way its parts slide apart. A
tenon or a tongue comes straight out of its housing, and a screwed part
comes straight off the face it meets. A half lap lifts off, a part through
a slot slides out either end, and a box joint opens either way its fingers
are open. A drawer slide lets a drawer run out the front and no other way.
A part with no joint can go any way with nothing in its path.

`packages/core/src/explode.ts` plans it in stages, outside in, and the
largest part stays put. A stage takes every part that can slide free of
everything left, and no two moves in a stage could cross. A part that
can't come off alone takes what holds it, such as a table's end frame, and
that group comes apart in later stages. On the way, the piece never
overlaps more than it does together. Parts whose joints hold each other
every way are the one exception. The part held least passes through what
holds it, and the bar over the model names them. Each move goes far
enough to rest clear of what's around it, now and in every later stage.

Once every part is off its joints, a last stage fans them all out from
the middle of the piece. A part goes further the nearer an edge it sits,
up and down as well as out, so a long low piece still spreads in three
dimensions. The fan-out is checked along its whole path, and it shortens
until no two parts meet on the way. Nothing comes apart through the floor.
Wherever a part would dip under it, the whole piece rises together by as
much, so nothing new meets. A joint pulled apart on its own lifts its
upper part off instead of dropping the lower one.

The slider's stages take turns, the last part on coming off first. Dragging
it back shows the piece going together in order. The view moves each part
every frame without drawing the page again, and a pin, a click or a box
select reads the part where it sits now.

A joint can come apart on its own too. Its card in the Edit tab does it,
and so do Claude's `show_joint` with the joint's id and another chat's
`focus_joint`. Its two parts come apart and the rest fades. The part that
moves is the one that comes to rest clear of every part soonest, faded
ones too. On the way it may pass through a faded part that holds it too,
and the bar names that part. The plan views, the room photo and a
suggested change show the piece together, so Explode waits for them.

A joint on its own also opens its section and sizes beside the model,
and the 3D view moves over to make room. `jointSection` in
`packages/core/src/drawings.ts` cuts through the joint twice, the way the
workshop drawings draw a part. A tongue joint is cut through its
thickness and through its width, a half lap along each part, and a box
joint through its fingers and across its corner. Each part's cut face is
hatched its own way, wood cut away stays white, and a fixing crossing the
cut is solid grey. Every real face gets a size, and each view takes the
largest standard scale that fits. Under the drawing are the joint's
settings and each part's cuts, in the cut list's own words.

## Drawers and doors open where the hardware says

Open slides out the drawers and swings the doors, and the rest of the
piece stays put. `packages/core/src/open.ts` works out what opens from
what a design already records, so there's no field to fill in. Parts
joined to each other move as one. A drawer slide or a hinge between two
such groups lets one of them open, and so does a wooden runner under a
drawer. The bigger group is the cabinet and stays. Hardware that can't be
read this way opens nothing, such as a hinge between two parts that are
also joined.

A drawer travels as far as its slide's spec says, by `travel_mm`, then
`length_mm`, then `nominal_length_mm`. Without one it goes the length of
the slide's model, or three quarters of its own depth. It never goes
further than its own depth. A door turns about the outer corner of its
hinged edge, which keeps an inset door out of the side beside it. That
edge is the one nearest the hinges and the part they're fixed to. A door
opens to 90°, or to the hinge's `opening_angle_deg`, and stops before it
runs into the piece. A flap turns on its top or bottom edge. A lid turns on
its back edge, where it meets the box, and a lid set in between the sides
turns about its top corner.

A drawer behind a door opens the door too, and the bar over the model says
so. The door takes the first half of the slider and the drawer the second.
Slides and mounting plates stay with the cabinet, and a hinge rides its
door.

`packages/web/src/spread.ts` says where each part sits now, for Open and
Explode both. A click, a pin, a label and a box select all read it, and a
pin on an open door is saved at its spot on the closed one. A piece is
either opened or pulled apart, so each puts the other away. Open waits for
the plan views, the room photo and a suggested change, as Explode does.

## Show me clears the way, then puts it back

A part named in a check, or in a step Claude took, can sit inside a closed
drawer. Show me picks and frames it, then makes sure you can see it.
`packages/web/src/reveal.ts` works out what's in the way, apart from any
drawing. A part counts as seen when about a third of what it shows on
that side is clear. A part already in sight is only picked and framed.

The gentlest help that works wins. First the view turns to a side that
shows the part. Next the drawer or door it's in or behind opens, along with
anything in front of that. Last, whatever still hides it goes see-through,
as few parts as will do. The view never looks up from under the floor. A
note over the model says what was opened or made see-through.

The help is lent. A part you pick on the model keeps it, so you can look
round inside an open drawer. It ends when you clear the pick, pick from a
list, or change Open, Explode or See-through yourself. Clearing, or picking
from a list, puts the camera back where it was before the first Show me. It
stays put if you changed one of those settings or moved the camera yourself.
A door you opened stays open. Nothing is saved, and no step is added to undo.

A picture shows what the window shows. Render, a screenshot for another chat
and the AI blend all keep the help, and wait for anything still moving. A
tab in the background draws no frames, so it's moved on by hand for them.
Claude is told what was opened or made see-through when your view goes with a
message. With more than 40 parts, they're framed without looking for what
hides them.

Following Claude as it works opens nothing, since the view would never sit
still. When that ends, or Show me how does, your own pick comes back. Any
help Show me had given ends too. The camera goes back to where it was before
the first Show me, unless you've moved it yourself. With a finger or the
mouse down, it waits to see whether that press turns the view. With no Show
me before it, a turn you followed leaves the camera where Claude's work was.

## Other chats use the same tools

Woodchuck is also an MCP server, so a chat app such as Crossband can work
on the open design. A message goes to Woodchuck's own Claude, which uses
the same tools. A colour change, or a new value for a parameter the design
already has, can skip that and apply directly. It goes through the same
operation as the Finish tab or a size slider, and Woodchuck's Claude is
told after its current step. A big change to a size waits for the
woodworker's yes, since a misheard number wastes timber. A request to
change the view moves the open window and never touches the design. One
that arrives as the window opens waits until the design is in, and the
parts it frames stay framed while the view gets ready.

A chat app may send a call twice, so each tool is safe to repeat. One that
sets something ends in the same place, and one that takes a step, such as
an undo or a new design, names the change or the design it means. A
second send then finds it done.

A chat app holds its turn while a tool runs, so no tool waits long. A
request hands over within a few seconds, and a progress tool answers at
once. Their results carry a background block, which lets the chat app
watch a long build without waiting on it.

The MCP server only relays, and the app works out every answer. A chat app
keeps the server running for as long as it runs, so anything the server
worked out itself would stay on old code after an update. With the app
doing the work, an update reaches the chat as soon as the app runs it.
