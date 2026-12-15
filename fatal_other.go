//go:build !windows

package main

// showFatal: elsewhere the error goes to stderr (and the journal) through log.Fatal.
func showFatal(string) {}
