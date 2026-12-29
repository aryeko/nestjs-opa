package authz_test

import data.authz

roles := {
	"viewer": {"actions": ["read"]},
	"operator": {"actions": ["stream"]},
}

action_maps := {"scoped_actions": {"stream": true}}

decide(inp) := allowed if {
	allowed := authz.result.allow with input as inp
		with data.roles as roles
		with data.actionMaps as action_maps
}

request(role, action, relationships) := {
	"subject": {"roles": [role]},
	"action": action,
	"relationships": relationships,
}

passed := {"resourceType": "camera", "resourceId": "1", "permission": "view", "allowed": true}

failed := object.union(passed, {"allowed": false})

test_unscoped_allowed_by_role if decide(request("viewer", "read", []))

test_unscoped_denied_without_role if not decide(request("viewer", "update", []))

test_scoped_allowed if decide(request("operator", "stream", [passed]))

test_scoped_denied_when_check_fails if not decide(request("operator", "stream", [failed]))

test_scoped_denied_when_any_check_fails if not decide(request("operator", "stream", [passed, failed]))

test_scoped_denied_without_checks if not decide(request("operator", "stream", []))

test_check_does_not_replace_role if not decide(request("viewer", "stream", [passed]))

test_unscoped_denied_when_declared_check_fails if not decide(request("viewer", "read", [failed]))

test_denied_when_relationships_missing if {
	not decide(object.remove(request("viewer", "read", []), ["relationships"]))
}

test_empty_input_denied if not decide({})
