# Letter Rush

A word game for up to 10 players, each on their own phone.

## Rules
- The host creates a game and shares the invite link.
- Each game has 10 rounds with 10 different random letters (Q, X and Z are left out).
- After a 3 second countdown, players have 60 seconds to fill in:
  Human name, Animal name, Vegetable or fruit, Object, City or country.
- After each round everyone sees all answers and scores.
- A word that starts with the letter and matches the list for its field scores
  2 points automatically.
- A word that starts with the letter but does not match (a typing mistake, another
  spelling of a name, a word in the wrong field, random letters) waits for the host,
  who taps Approve (2 points) or Reject (0). The host can change the choice until
  the next round starts, and everyone sees the decision.
- Empty fields, wrong first letters and single letters score 0.
- Common other spellings count (Riyadh or Riyad), and so does an added "city" or
  "country" ("Beirut city"). Other spellings go to the host.
- The host starts the next round once every waiting answer is decided.
  After round 10 the winner is shown.

## Option 1: try it at home (same Wi-Fi)
1. Install Node.js (version 18 or newer) from https://nodejs.org
2. Unzip this folder, open a terminal inside it and run: `node server.js`
3. Open the "Phones on the same Wi-Fi" address it prints, create a game and share the link.
   Keep the computer on while playing. If the computer asks to allow connections, allow them.

## Option 2: put it online (play from anywhere)
1. Create a free account at https://github.com, make a new repository, and upload all
   the files, keeping `index.html` inside the `public` folder and the word lists inside
   the `words` folder.
2. Create an account at https://render.com and choose New > Web Service.
3. Connect the repository. Set Build Command `npm install`, Start Command `npm start`,
   and choose the Free instance type.
4. When it finishes, open the address Render gives you. That is your game.

On the free plan the site sleeps after 15 minutes without visitors, and the next
visit takes about a minute to wake it.

## Good to know
- Games are kept in memory. Restarting the server ends games in progress.
- Words are checked in English against the lists in the `words` folder. The lists
  cover common words, not every name, city or object. The host decides on the rest.
- To add words, type them into the matching file separated by commas, then restart
  the server (on Render, save the change on GitHub and it redeploys).
- A player who refreshes or reopens the link gets their place back.
- A player who taps "Leave game" during a game stays on the scoreboard marked "left"
  with their points. The round in progress does not count for them. Joining again with
  the same name restores the points. The winner is picked from players who stayed.
  "Play again" removes players who left.

## Changing the rules
Edit the settings at the top of `server.js` (rounds, seconds, points, letters, categories).
