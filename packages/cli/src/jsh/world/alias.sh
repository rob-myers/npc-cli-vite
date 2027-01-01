follow () {
  followed=$1
  shift 1
  act $@ follow:$followed
}

lastPicked () {
  echo /shared/pred/lastPicked
}

# lastPicked emitted last
picked () {
  # /shared/pred/picked | map Array.from
  /shared/pred/picked | split
}

pickGdKey () {
  pick as:meta.gdKey 1
}

pickGdKeys () {
  pick as:meta.gdKey $@
}

pickGrKey () {
  pick as:meta.grKey 1
}

playerKey () {
  call '({ w }) => w.player.key ?? null'
}

playerPath () {
  echo /shared/pred/player
}

point () {
  aim with:hand "$@"
}

setPlayer () {
  w player.setKey $1
}
