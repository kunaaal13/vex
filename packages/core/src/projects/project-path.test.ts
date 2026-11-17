import { expect, test } from "bun:test"

import { folderName, isInsideFolder, projectPathProblem } from "./project-path"

const HOME = "/Users/ada"

test("a plain folder under the home is a project folder", () => {
  expect(projectPathProblem("/Users/ada/code/site", HOME)).toBeNull()
  expect(projectPathProblem("/Users/ada/code/site/", HOME)).toBeNull()
})

test("relative, parent and empty parts are refused", () => {
  expect(projectPathProblem("code/site", HOME)).toContain("absolute")
  expect(projectPathProblem("/Users/ada/code/../../bob", HOME)).toContain("..")
  expect(projectPathProblem("/Users/ada/./code", HOME)).toContain("..")
  expect(projectPathProblem("/Users/ada//code", HOME)).toContain("empty")
})

test("folders outside the home, and the home itself, are refused", () => {
  expect(projectPathProblem("/etc", HOME)).toContain("inside your home")
  expect(projectPathProblem("/Users/adam/code", HOME)).toContain("inside your home")
  expect(projectPathProblem("/Users/ada", HOME)).toContain("not the home folder")
  expect(projectPathProblem("/Users/ada/", HOME)).toContain("not the home folder")
})

test("isInsideFolder compares whole path parts", () => {
  expect(isInsideFolder("/a/b/c", "/a/b")).toBe(true)
  expect(isInsideFolder("/a/bc", "/a/b")).toBe(false)
  expect(isInsideFolder("/a/b", "/a/b/")).toBe(false)
  expect(isInsideFolder("/x", "/")).toBe(true)
})

test("folderName is the last part", () => {
  expect(folderName("/Users/ada/code/site/")).toBe("site")
})
