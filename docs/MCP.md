# The MCP server

Woodchuck is also an MCP server, so a chat app such as Crossband can work
on the open design. MCP is a standard way for an AI app to call another
program's tools, described at
[modelcontextprotocol.io](https://modelcontextprotocol.io). The server
talks to the chat app over stdio and to the running Woodchuck over HTTP,
so every change shows live in the Woodchuck window.

## Connect it

The chat app starts the server itself. Give it Node with the tsx loader
and the server's file:

```json
{
  "command": "/path/to/node",
  "args": [
    "--import", "file:///path/to/woodchuck/node_modules/tsx/dist/loader.mjs",
    "/path/to/woodchuck/packages/server/src/mcp.ts"
  ],
  "label": "Working on the furniture design"
}
```

The server finds the app at `WOODCHUCK_URL`, and its view notes name
`WOODCHUCK_CALLER`. [CONFIG.md](CONFIG.md) has both. Restart the chat app
after changing a tool's name, description or inputs, since it reads the
tools when it starts.

## The server only relays

Every answer comes from the running app. A summary of the design, a part
sheet's notes, a change of size or colour and a sheet of the drawings as
a picture are each worked out by the app, from the design it has open.
The server passes each call on and hands back what the app says.

A chat app keeps the server running for as long as it runs. An update to
Woodchuck therefore reaches the chat as soon as the app is running it,
with no restart of the chat app. The server keeps only its tools' inputs,
which the chat app reads when it connects. It also writes the links,
since it knows the address it reaches the app at. A test fails if it runs
any other part of Woodchuck's woodworking code.

Crossband reads the first 900 characters of a tool's description and
drops the rest. Each description keeps within that, and a test holds it
there. The finer points of a tool go in the descriptions of its inputs.

## A change is for the design last read

The woodworker can open another design between two calls. A size or a
change's number worked out from the first would then be wrong for the
second. The server remembers the design the chat last read, and names it
with each change. The app refuses a change for a design that isn't open.
The reply names both designs. If the woodworker means the open one, the
chat reads it with `woodchuck_design` and works the change out again. A yes
given for the other design doesn't count. To go back to the other, the chat
opens it with `woodchuck_designs`.

Nothing new is asked of the chat app. A change sent before anything has
been read goes to the open design. The server moves on to another design
only with a reply that names it, such as a summary, a drawing, a picture or
a question that waits for the woodworker's yes. `woodchuck_progress`,
`woodchuck_reply` and `woodchuck_ask` don't count, since a build's progress
doesn't say whose it is.

Some calls always act on the open design, since they go by what the
woodworker sees or says:

- `woodchuck_ask` sends its message to the open design's chat.
- `woodchuck_view` changes the window, and `stands` and `spacing_mm` are
  kept with the open design.
- `woodchuck_photo` with `show`, `lens_degrees` or `shadow` changes the
  photo on screen.
- `woodchuck_designs` with `star` and no design stars the open one.

`woodchuck_part` works on the parts library, which every design shares.

Chats that share one MCP server process share the last design read. When
one of them reads another design, the next change from any of them is for
that design. Chats with a process each keep their own.

## The tools

| Tool | What it does |
|---|---|
| `woodchuck_ask` | Sends a message to Woodchuck's own Claude, which changes the design with its woodworking tools. A quick answer comes straight back, and a build hands over within a few seconds. Sent mid-build, the message reaches Claude after its current step and redirects the build. |
| `woodchuck_progress` | Says at once what Woodchuck's Claude is doing, its steps and time so far, whether it waits on the woodworker, and its reply once it's done. |
| `woodchuck_reply` | Waits a few seconds for the latest request to finish, then gives what Claude said and did, or how it's going. |
| `woodchuck_part` | Lists the parts library, uses a proposed part, publishes one on GitHub or removes one. `use` keeps it on your computer. Only `share` publishes. |
| `woodchuck_preview` | Applies the preview Woodchuck's Claude is showing, or says not now. |
| `woodchuck_finish` | Changes colours straight away, through the same operation as the Finish tab, mid-build too. It takes one colour, a fade through up to four, or two colours in the grain. Woodchuck's Claude is told after its current step. |
| `woodchuck_variation` | Lists, adds, picks, renames and deletes the design's colour variations. Each is one undo step. |
| `woodchuck_set_param` | Sets parameters the design already has straight away, mid-build too, as one undo step. A change over 20%, or to zero or less, waits for the woodworker's yes. Woodchuck's Claude is told after its current step. |
| `woodchuck_colours` | Lists the Linolie and Osmo colours by number and name. |
| `woodchuck_view` | Changes what the open window shows: the 3D or plan views, look, lighting, camera, orbit, see-through, exploding, opening doors, variations or named versions side by side, the room photo, highlights, the waiting preview, a worked joint, a panel tab, Print and a download. |
| `woodchuck_status` | Sums up the design: its problems, timber, finishes, joint ids, what opens and latest changes by number. |
| `woodchuck_undo` | Undoes the latest change, named by its number. |
| `woodchuck_redo` | Puts back the change undone last, named by its number. |
| `woodchuck_designs` | Lists, opens, starts, copies, renames, stars and deletes designs, as the design menu does, and links to the open one's file. |
| `woodchuck_history` | Lists the design's saved versions by id, names one to keep, or restores one after the woodworker's yes. |
| `woodchuck_drawings` | Lists the workshop drawings by sheet, all or some, on A4 or A3, and sends one sheet back as a picture. It links to them as a PDF and to the cut list as a spreadsheet file. |
| `woodchuck_stock` | Reads the cutting plan board by board, or sets the boards and sheets the woodworker already has, the widths and lengths the yard sells and the saw kerf, as one undo step. |
| `woodchuck_photo` | Works the room photo bar: shows the design in its photo and sets the lens and shadow. The AI blend and removing the photo wait for the woodworker's yes. |
| `woodchuck_design` | Reads the design in short lines: its parameters, materials, parts with their sizes in mm and their shapes, overall size and problems. |
| `woodchuck_blender` | Lists what's in the design's file for Blender and links to it, with the drawers and doors shut or open. It brings the camera of a room photo once the woodworker has lined the piece up with it. [BLENDER.md](BLENDER.md) says how to use it. |
| `woodchuck_read` | Reads any part of the design as the app shows it: each part's sheet from the workshop drawings, the joints, the cut list, the cutting plan, the drilling and hardware lists, every check, or the design's file. |
| `woodchuck_picture` | Draws the design, or a waiting preview, in the Finished look, and returns the picture to look at. |
| `woodchuck_screenshot` | Returns what the open window shows right now, as pictures to look at, with a line saying what they show. |

## Sending a call twice

A chat app may send a call again when the first seems lost, so every tool
is safe to repeat. A tool that sets something, such as a size, a colour or
the view, ends in the same place however often it's sent. The tools that
take a step name the step instead. `woodchuck_undo` and `woodchuck_redo`
take a change's number from `woodchuck_status`, and a change already undone
or back in the design is left there. `woodchuck_designs` names a design by
its id, and new and copy count as done once a design of that name is
open. Starring sets starred to true or false. `woodchuck_stock` replaces a
material's whole list of the wood the woodworker has, so the same list
sent again changes nothing.

Some steps can't be taken back, or cost money. Deleting a design, removing
the room photo, restoring a version and an AI blend each wait for the
woodworker's yes, given as `confirmed`. A second delete or removal finds
it gone, and a second restore finds the design already as that version.
Publishing a part on GitHub and removing one can't be
taken back, so `woodchuck_part` wants `confirmed` for both. A blend is a new one each time it's sent, so it's an exception. An
undo or a redo only moves the latest change, so going back further is one
call a change, latest first. The window's own Undo and Redo name their
change the same way, so a second click can't take another step.

`turn_degrees`, `zoom` and `render` are exceptions too. They turn, zoom or
save a picture each time they're sent.

## Finishing every exposed surface

`woodchuck_finish` takes the target `piece:exposed`, for every surface you
can see from outside with the doors and drawers shut. `except` lists what to
leave out, as `facing:back` for everything facing that way, a part or one
face. Give the whole list each time. A surface on the list loses the
finish, and every other exposed surface takes it.

A fade over them runs across the whole piece unless you ask for each part
on its own. To turn the fade, send it again with the new direction and the
same `except`. Any fade already over the whole piece is replaced.

A fade takes two to four colours, in the order they go on. To overlap them
or thin one, give `each`, with one entry for each colour. An entry can set
`from_pct`, `to_pct`, `soft_pct` and `strength_pct`, and whatever it leaves
out stays where an even spread puts it.

## Standing the piece free in the room

`stands` in `woodchuck_view` says where the Finished look puts the piece:
`wall`, with its back to one, or `free`, in the middle of the room and lit
from both sides. The design keeps it, so it's set even with no window open,
and `woodchuck_picture` draws the same.

## Comparing colours side by side

`woodchuck_variation` keeps several sets of colours for the one piece.
`add` copies the colours it's on under a new `name` and moves to the copy,
so `woodchuck_finish` then colours that one. Give `woodchuck_finish` a
`variation` to colour one by name wherever the design is. `pick` moves to another by
name. Adding a name that's there already, or deleting one that's gone,
changes nothing, and the reply says which one the design is on.

`woodchuck_view` with `compare` stands them in a row in the open window,
and `woodchuck_picture` with `compare` set to `colours` draws the row with
their names. `open` opens the one the design is on and leaves the rest
beside it, shut. `compare` can't go with `explode`, `focus_joint`,
`see_through`, the photo or the plan views.

`spacing_mm` in `woodchuck_view` sets the space between pieces, from `0`,
touching, to `2000`. `usual` goes back to one that suits their size. The
design keeps the space, so it's set even with no window open, and
`woodchuck_picture` draws the row with it.

## Naming a version to come back to

`woodchuck_history` with `name` names the design as it is, or an older
version given by its id. `rename` and `remove_name` change only the name.
`restore` takes a name as well as an id. Naming one that already has that
name, or removing a name that's gone, changes nothing.

Woodchuck's Claude can also list, name and restore versions itself, when the
message you send it asks for that.

`woodchuck_view` with `compare_versions` stands the named versions beside
the piece as it is. `woodchuck_picture` takes `compare` as `colours` or
`versions` and draws either row. `version` picks one of them by name, or
the piece as it is with `now`, and brings the row up if it isn't showing.
`open` in the same call opens that one, and `open_parts` takes that
version's own drawers and doors. Without `version`, `open` is for the piece
as it is. `compare_versions` has the same limits as
`compare`, and the two can't both be on.

## Changing a size straight away

`woodchuck_set_param` sets parameters the design already has, such as
`top_length`, through the same operation as the size sliders in the app.
Every size worked out from a parameter moves with it. Give each change as
`value_mm` for a size in millimetres, `value` for a count or another unit,
or `expression` for a formula of other parameters. Making a new parameter
is Claude's job, so the tool refuses a name the design doesn't have. It
also refuses a formula that doesn't read, names something the design
lacks, loops back on itself or doesn't work out to a number. A refused
call changes nothing, even when its other changes were fine.

A misheard number is the main risk in a voice chat, since "15" and "50"
sound alike. The tool's description asks the calling model to say each
change back and wait for a yes. A change of more than 20% of a parameter's
value, or one to zero or less, is refused until the call sets `confirmed`
to true. That refusal gives the old and new values and a question to put
to the woodworker.

The reply gives each old and new value and the sizes worked out from them
that moved. It counts the parts that moved and names each problem the
change fixed. It names each new error and warning too, and each one the
change made worse or changed, up to 20 of each. A parameter that was a formula gets a line naming
what the formula followed. A plain number in its place stops it following
them, and undo puts the formula back. The window brings the whole model
into view, with a note naming the change.

`woodchuck_design` reads the open design in short lines for another
model. It gives the parameters with their values and formulas, the
materials, each part's size and the overall size. It also lists the
problems and says whether Woodchuck's Claude is busy. Copies in an array
share one line, such as `false_front ×5`, and each list stops at a cap
with how many more there are.

A part with cuts has its shape on its line too. A slope gives its two ends
and its angle, such as `top sloped from 150 at the back to 80 at the
front, 10.4°`. Holes, notches, bevels, recesses and corners cut off are
counted, such as `2 holes, 1 notch`. `woodchuck_read` gives a bevel's sizes,
its angle and the square edge it leaves. It gives a recess's size, depth,
face and centre.

A prop's line gives its maker, its model and the page its size came from,
when it has them. They're in quotes, since they can come from a web page.
`woodchuck_read` with `file` gives them too. No tool here changes a prop,
so ask Woodchuck's Claude to with `woodchuck_ask`.

## Reading the whole design

`woodchuck_read` gives another chat anything the app shows about the
design, as text. Its `what` picks which part to read.

- `parts` gives each part's sheet from the workshop drawings, notes and
  all, even when the PDF leaves them off. That's its cut size, its face
  side and face edge, the side of the piece each view shows and every
  numbered note.
  - Each note places its cut along from an end, and across and through
    from the face edge and face side.
  - A note on screw or dowel holes gives the centre of every hole.
  - A Domino's note gives the face the joiner's fence sits on, the height
    to dial in and its pencil centre line.
- `joints` lists each joint by id, with the two parts it joins and its
  settings, and says which came from the joint library.
- `cut_list`, `cutting_plan`, `drilling` and `hardware` give those lists.
  The hardware list counts the joints' screws and dowels too.
- `checks` gives every problem in full, where `woodchuck_design` stops at
  a cap.
- `file` gives the design's own JSON.

`part` narrows the parts, joints, cut list and drilling list to one part.
It takes a part's id, an array copy such as `shelf#2`, a row number from
the cut list or a row's name. A chat asked where a cut is, or which face
it's in, reads the answer here instead of guessing.

## Turning the model while you talk

`woodchuck_view` with `orbit` set to `"start"` keeps the camera turning
slowly around the model, once round in about half a minute. Add
`orbit_degrees_per_second` for another speed, from 1 to 60 either way,
where a positive speed turns it to the right. It eases in, keeps going
while the look, lighting, zoom or fit change, and eases out at `"stop"`.
It also stops when the woodworker takes the camera, picks a camera view or
opens the plan views. A room photo keeps the model still, and so does a
computer set to reduce motion. For a single turn, `turn_degrees` turns the
camera once and leaves it there.

## Pulling it apart

`woodchuck_view` with `explode` pulls the piece apart the way it goes
together. A value of 1 is fully apart, 0 is back together, and a number
between leaves it partly apart. `focus_joint` pulls one joint apart on its
own and fades the rest, and opens the joint's section and sizes beside the
model. It takes a joint's id, which `woodchuck_status` lists.
`close_drawer` puts the section away. An empty `focus_joint` goes back to the whole piece, put together.
The plan views and the room photo show the piece together, so the tool
refuses either with `explode` or `focus_joint`. A joint the design doesn't
have is refused with a list of the ones it has.

## Opening the drawers and doors

`woodchuck_view` with `open` slides out every drawer and swings open every
door. A value of 1 is fully open, 0 is closed, and a number between is
partly open. `open_parts` names the ones to change, by id or by name, and
the rest stay as they are. On its own it opens them fully. For one drawer
on its own, send `open` at 0 first, then name the drawer.

`woodchuck_status` lists what opens and each one's id. A drawer behind a
door opens the door too, and closing the door closes the drawer. A name
nothing has is refused with a list of what opens. The plan views, the room
photo, `explode` and `focus_joint` can't go with `open`.

## Showing a hidden part

`woodchuck_view` with `highlight` picks parts by id. A part already in
sight is only picked. For a hidden one, the window does what Show me does.
It turns the view, opens the drawer or door the part is behind, or makes
what's in front see-through. A camera view, turn or zoom in the same call
is kept, and so is anything `open` closes. Send `reveal` as false to pick
the parts and move nothing.

An empty `highlight` puts the view back, and so does highlighting something
else. `woodchuck_screenshot` and a picture saved with `render` show the
parts as the window does. Both wait for anything still moving. The
screenshot's words say what was opened or made see-through. Sending the same
highlight twice changes nothing more.

## What a change did to the problems

A change can break something, or make a fault bigger, without the count of
errors moving. The app works that out when the design changes, and
the reply says it in the same words as the note in the window. It reads
like this:

```
Made worse: left and right run into each other by 15 mm, up from 10 mm.
```

A line that starts with "Changed" is a problem that was there already and
now reads another way. The check can't say if it's better or worse, so
don't claim either.

`woodchuck_undo`, `woodchuck_redo`, `woodchuck_stock`, `woodchuck_finish`,
`woodchuck_variation` and restoring a version with `woodchuck_history` all
add it to their reply. It names up to three problems of each kind and counts
the rest. `woodchuck_set_param` lists them in its account of the checks.
When the problems are as they were, the reply adds nothing. A hardware
name can come from a web page, so the words give it on one line, cut short
and in quotes. Treat it as a name only. The
[architecture notes](../ARCHITECTURE.md#the-app-says-when-a-change-makes-things-worse)
say what counts as worse.

The window's note takes changes made close together as one, so it can say
more than the reply to a single change. `woodchuck_view` with `change_note`
as `"close"` puts the note away. Its Show me is `highlight` with the parts,
and its Undo is `woodchuck_undo`. Sending any of them twice is safe.

## Opening the Print window

`woodchuck_view` with `print` opens the window's Print window with what you
name ticked: `plan` for the cutting plan, `parts` for the part drawings,
`lists` for the cut, drilling and hardware lists and `assembly` for what
to do before the glue goes on, the order to put it together and the slide
positions. `print` as `"close"`
closes it. Sending either twice changes nothing more.

## Opening a tab

`woodchuck_view` with `tab` opens that tab of the side panel, by its name
on screen. Make holds the workshop drawings, the cut list and the cutting
layout. Check holds the problems, Finish the timber and colours, Edit the
picked part and the sizes, and History every change and the
named versions. The tool's description tells the calling model to open Make for "show me the
cut list", so it needn't ask Woodchuck's Claude.

A tab brings the side panel back, whether it was folded or hidden by
filling the window. It can't go with `fill_window` set to true. The 3D view
or the plan views stay as they were. A highlight opens Edit by itself, and
a tab named with it wins.

## Timing

A chat app holds its turn while a tool runs, so no tool here waits long.
`woodchuck_ask` waits up to about six seconds for a quick answer. A longer
build carries on in the Woodchuck window, and the tool returns with how
it's going. Sent while Woodchuck's Claude is working, a message returns at
once. `woodchuck_progress` answers at once, and `woodchuck_reply` waits up
to about eight seconds. `woodchuck_finish`, `woodchuck_set_param`,
`woodchuck_design` and `woodchuck_view` return within a second, since no
model is involved.

Every tool but `woodchuck_ask` and `woodchuck_preview` also asks Woodchuck
to warm its Claude's prompt cache, without waiting, at most once a minute.
Woodchuck sends a warm-up only once the cache has gone cold, so a message
after a long pause starts sooner. Those two send Claude a message, which
writes the cache itself.

## Watching a build

`woodchuck_ask`, `woodchuck_progress` and `woodchuck_reply` each put a
`background` block in the result's `structuredContent`, beside the words.
A chat app reads it to watch a long build without holding its turn.

```json
{ "background": {
    "job": "u1a2b3",
    "state": "running",
    "title": "Woodchuck",
    "progress_tool": "woodchuck_progress",
    "stage": "Writing the design, 24 parts so far",
    "steps": 48,
    "elapsed_s": 312,
    "waiting_for": null,
    "ask": "",
    "reply": "",
    "outcome": null,
    "error": "",
    "parts": 18,
    "edits": 42,
    "answered": "",
    "said": "Carcass done. Now the drawers."
} }
```

- `job` names the message that started the request. A new one means a new
  turn, such as one a late message started.
- `state` is `running`, `waiting`, `done` or `idle`. A request that an
  error or Stop ended early is `done` here too, so a chat app that knows
  only these four still hears it's over.
- `outcome` says how a request that's over ended, as `finished`, `failed`
  or `stopped`. It's null while Claude works or waits. `error` holds the
  error that ended a failed request.
- `progress_tool` names the tool that gives a fresh block. It takes no
  arguments and answers within a second.
- `stage` is one plain line for what Claude is doing now, in the words the
  Woodchuck window shows, such as thinking or looking something up. It's
  empty once the request is over or waiting. For a new design it counts the
  parts already in the design and the ones Claude is writing, so it can run
  ahead of `parts`. A search's words are quoted and cut short, since they
  can come from a web page.
- `said` holds the last line Claude said out loud while it works, such as
  what it plans to do next. These are Claude's own words, and
  `stage` is the app's. It's empty once the request is over or waiting, when
  `reply` has everything Claude said.
- `waiting_for` and `ask` say what Claude waits on, with the question or
  the preview's title.
- `reply` holds what Claude said and did, once it's done or waiting. A
  failed or stopped request's reply opens with how it ended, and says the
  woodworker can ask Claude to carry on.
- `steps` counts Claude's tool calls in this request.
- `parts` counts the parts in the design, and `edits` counts Claude's edits
  in this request. Both grow during a build, and the Woodchuck window
  shows each part as it's added. One call can make a whole list of edits,
  so `edits` often grows faster than `steps`.
- `answered` is a line when a message sent while Claude worked was taken
  as the reply to its plan or question, which means Claude isn't waiting
  on it. It's empty otherwise.

The app's own `GET /api/progress` gives the same facts, with the last
three steps and any messages Claude hasn't read yet. Its `state` names
`failed` and `stopped` as states of their own.

## Pictures

`woodchuck_picture` asks the server for a picture, which it draws by
opening its own page in a headless Chrome. The picture comes back in the
tool's result, and a chat app that keeps a tool's pictures, as Crossband
does, shows it to everyone in the chat. The tool also gives the picture's
link. A link to 127.0.0.1 opens only on this computer, and it shows as a
broken image anywhere else. The tool tells the calling model to leave
such a link out of its reply. When `WOODCHUCK_URL` names an address other
devices can reach, the tool offers a markdown line for a chat app that
can't show a tool's pictures.

`woodchuck_drawings` lists the workshop drawings by sheet number. It
sends one sheet back as a picture when `sheet` names it, drawn the same
way as the PDF. A part sheet leaves its numbered notes off unless `notes`
is true, as the Print window's With notes tick does. `only` takes `plan`,
`parts`, `lists` and `assembly`, as the window's ticks do, and the sheets are then
numbered as they'd print. It links to a PDF of what was asked for. Its links
say when they open only on this computer. `woodchuck_read` gives the part
sheets in words.

`woodchuck_blender` asks the open windows for the camera of the design's
room photo, since each browser remembers its own line-up. The first window
that has the piece lined up gives it. Opening the photo isn't enough. The
woodworker, or `woodchuck_view` with `turn_degrees` or `zoom`, has to move the
piece in that photo, for that design. The link holds the camera, so it
still works once the window closes. It works for that design and photo
only. The link also carries the photo's stored name, which is the time it
was added and some random letters. The reply says the photo isn't in the
file and what size to set in Blender. When there's a photo but no camera,
it says why.

`woodchuck_screenshot` shows the calling model what the woodworker sees.
The server asks the open window over its socket, and the window answers
within a few seconds. It sends the 3D view from the woodworker's own
camera, with the piece or a joint pulled apart and the parts picked, or
the plan view's drawing. A joint's section, when it's open, comes as a
second picture. A line of words says what they show. The room photo stays
out unless `with_photo` is true. With no window open, the tool says so,
and `woodchuck_picture` draws the design instead. A chat app passes these
pictures to its model only if it keeps images from a tool's result.
