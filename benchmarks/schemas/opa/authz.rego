package authz

default result := {"allow": false}

result := {"allow": true} if {
	input.action == "document.view"
	input.relationship.allowed
}
