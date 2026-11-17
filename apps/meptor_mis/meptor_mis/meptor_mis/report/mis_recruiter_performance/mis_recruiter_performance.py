from meptor_mis import pipeline as P
from meptor_mis.mis import team


def execute(filters=None):
	return team.execute(filters, (P.CANDIDATE, P.EMPLOYER), "Recruiter / BD")
