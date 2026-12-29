package authz

default allow := false

result := {"allow": allow}

# The caller's role must grant the action, and every SpiceDB check that the
# policy class ran must have passed. It supplies input.relationships.
allow if {
	some role in input.subject.roles
	input.action in data.roles[role].actions
	relationships_ok
}

relationships_ok if {
	has_required_checks
	every relationship in input.relationships {
		relationship.allowed == true
	}
}

has_required_checks if not data.actionMaps.scoped_actions[input.action]

# A scoped action is denied if the policy class forgot its check.
has_required_checks if count(input.relationships) > 0
