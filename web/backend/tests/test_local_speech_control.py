from app.local_speech import LocalSpeech

def test_stopping_idle_speech_does_not_initialize_a_native_voice_or_claim_an_owner():
    service=LocalSpeech()
    def forbidden_start():
        raise AssertionError('Idle stop must not initialize native audio')
    service.start=forbidden_start
    for owner in ('software-assistant:assistant:demo','software-assistant:rem:demo',''):
        result=service.command('stop',{'owner':owner})
        assert result['state']=='STOPPED'
        assert result['owner']==''
        assert service.thread is None
        assert service.commands.empty()
