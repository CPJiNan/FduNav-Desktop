import {startPlugin} from '../../shared/start'
import {TreeholePage} from './TreeholePage'

void startPlugin((client,username) => {
    window.research = {
        scorePosts: (posts,interests) => client.call('research.scorePosts',posts,interests),
        relatedTags: (tags,interests) => client.call('research.relatedTags',tags,interests),
        posts: before => client.call('research.posts',before),
        searchCandidates: (query,accurate,offset,endTime) => client.call('research.searchCandidates',query,accurate,offset,endTime),
        image: url => client.call('research.image',url),
        floors: (id,offset) => client.call('research.floors',id,offset),
        get: () => client.call('research.get'),
        save: input => client.call('research.save',input),
        login: input => client.call('research.login',input),
        logout: () => client.call('research.logout')
    }
    return <TreeholePage username={username} onSettings={()=>void client.navigate('settings.research')}/>
})
