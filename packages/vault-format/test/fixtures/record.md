---
# record frontmatter comment
labkit: record
schema: 1
id: r_REC1234
project: p_ABC234
type: experiment
date: 2026-11-29
title: 'Record: title'
tags: ["one", 'two'] # tags comment
files:
  - root: self
    path: notes/input.md
    label: "Input"
    provenance:
      source: bench
      flags: [raw, reviewed]
  - root: root_ABC234
    path: raw/result.csv
    future: { keep: true }
futureTop:
  nested: retained
---
#   Record H1   

## 操作
1. Keep this list.
2. Keep this spacing.

## Custom
Unknown body section.
